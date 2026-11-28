// Client de l'API REST de Paperless-ngx (moteur documentaire caché : OCR et archivage). `fetch` natif, délai de 60 s
// par appel. Les erreurs sont classées « temporaires » (réseau, délai, 5xx, 429 : on peut réessayer) ou définitives
// (autres 4xx). Le jeton d'API n'apparaît jamais dans un message d'erreur ni dans un journal.
import { configPaperless } from "@/lib/connecteurs/config";
import { env } from "@/lib/env";

export class ErreurPaperless extends Error {
  constructor(
    message: string,
    public readonly temporaire: boolean,
  ) {
    super(message);
    this.name = "ErreurPaperless";
  }
}

export type ClientPaperless = {
  /** Envoie un fichier ; renvoie l'uuid de la tâche de traitement Paperless. */
  televerser(
    f: { nom: string; type: string; contenu: Buffer; titre?: string; creeLe?: Date },
    signal?: AbortSignal,
  ): Promise<string>;
  etatTeleversement(
    uuid: string,
    signal?: AbortSignal,
  ): Promise<
    | { etat: "en_cours" }
    | { etat: "reussi"; documentId: number }
    | { etat: "doublon"; documentId: number }
    | { etat: "echec"; raison: string }
  >;
  lireDocument(
    id: number,
    signal?: AbortSignal,
  ): Promise<{ id: number; titre: string; contenu: string; typeMime: string; creeLe: Date | null }>;
  telechargerOriginal(
    id: number,
    signal?: AbortSignal,
  ): Promise<{ contenu: ReadableStream<Uint8Array>; type: string; nom: string }>;
};

const DELAI_MS = 60_000;

/** Extrait le nom de fichier d'un en-tête Content-Disposition ; repli sur `document-<id>`. */
function nomDepuisEntete(entete: string | null, repli: string): string {
  const etendu = entete?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (etendu) {
    try {
      return decodeURIComponent(etendu);
    } catch {
      /* repli ci-dessous */
    }
  }
  return entete?.match(/filename="?([^";]+)"?/i)?.[1] ?? repli;
}

export function creerClientPaperless(c: { url: string; jeton: string }): ClientPaperless {
  const base = c.url.replace(/\/+$/, "");

  async function appeler(chemin: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const delai = AbortSignal.timeout(DELAI_MS);
    let reponse: Response;
    try {
      reponse = await fetch(`${base}${chemin}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Token ${c.jeton}`, Accept: "application/json; version=5" },
        signal: signal ? AbortSignal.any([signal, delai]) : delai,
      });
    } catch (e) {
      // Ni le jeton ni l'URL complète : seulement la nature de la panne.
      const nom = e instanceof Error ? e.name : "";
      if (nom === "TimeoutError") throw new ErreurPaperless("Paperless n'a pas répondu à temps.", true);
      if (nom === "AbortError") throw new ErreurPaperless("Appel à Paperless interrompu.", true);
      throw new ErreurPaperless("Paperless est injoignable.", true);
    }
    if (!reponse.ok) {
      await reponse.body?.cancel().catch(() => undefined);
      const temporaire = reponse.status >= 500 || reponse.status === 429;
      throw new ErreurPaperless(`Paperless a répondu ${reponse.status}.`, temporaire);
    }
    return reponse;
  }

  return {
    async televerser(f, signal) {
      const form = new FormData();
      form.append("document", new Blob([new Uint8Array(f.contenu)], { type: f.type }), f.nom);
      if (f.titre) form.append("title", f.titre);
      if (f.creeLe) form.append("created", f.creeLe.toISOString());
      const r = await appeler("/api/documents/post_document/", { method: "POST", body: form }, signal);
      const uuid = ((await r.json()) as unknown);
      if (typeof uuid !== "string" || !uuid) throw new ErreurPaperless("Réponse inattendue de Paperless.", false);
      return uuid;
    },

    async etatTeleversement(uuid, signal) {
      const r = await appeler(`/api/tasks/?task_id=${encodeURIComponent(uuid)}`, { method: "GET" }, signal);
      const liste = (await r.json()) as { status?: string; result?: string | null; related_document?: string | number | null }[];
      const t = Array.isArray(liste) ? liste[0] : undefined;
      // Tâche pas encore visible : on considère qu'elle est en attente.
      if (!t || t.status === "PENDING" || t.status === "STARTED" || t.status === "RETRY") return { etat: "en_cours" };
      if (t.status === "SUCCESS") {
        const id = Number(t.related_document);
        if (!Number.isInteger(id)) throw new ErreurPaperless("Réponse inattendue de Paperless.", false);
        return { etat: "reussi", documentId: id };
      }
      const raison = t.result ?? "échec inconnu";
      const doublon = /duplicate/i.test(raison) ? raison.match(/#(\d+)/) : null;
      if (doublon) return { etat: "doublon", documentId: Number(doublon[1]) };
      return { etat: "echec", raison };
    },

    async lireDocument(id, signal) {
      const r = await appeler(`/api/documents/${id}/`, { method: "GET" }, signal);
      const d = (await r.json()) as {
        id: number;
        title?: string;
        content?: string;
        mime_type?: string;
        created?: string | null;
      };
      const cree = d.created ? new Date(d.created) : null;
      return {
        id: d.id,
        titre: d.title ?? "",
        contenu: d.content ?? "",
        typeMime: d.mime_type ?? "application/octet-stream",
        creeLe: cree && !Number.isNaN(cree.getTime()) ? cree : null,
      };
    },

    async telechargerOriginal(id, signal) {
      const r = await appeler(`/api/documents/${id}/download/?original=true`, { method: "GET" }, signal);
      if (!r.body) throw new ErreurPaperless("Réponse inattendue de Paperless.", false);
      return {
        contenu: r.body,
        type: r.headers.get("content-type") ?? "application/octet-stream",
        nom: nomDepuisEntete(r.headers.get("content-disposition"), `document-${id}`),
      };
    },
  };
}

/** Client réel si Paperless est configuré, faux client en mémoire si JG_CONNECTEURS_FACTICES=1, sinon `null`. */
export async function obtenirClientPaperless(): Promise<ClientPaperless | null> {
  if (env().JG_CONNECTEURS_FACTICES === "1") {
    const { clientPaperlessFactice } = await import("./factice");
    return clientPaperlessFactice;
  }
  const c = await configPaperless();
  return c ? creerClientPaperless(c) : null;
}
