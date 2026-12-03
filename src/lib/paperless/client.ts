// Client de l'API REST de Paperless-ngx (moteur documentaire caché : OCR et archivage). `fetch` natif, délai de 60 s
// par appel. Les erreurs sont classées « temporaires » (réseau, délai, 5xx, 429 : on peut réessayer) ou définitives
// (autres 4xx). Le jeton d'API n'apparaît jamais dans un message d'erreur ni dans un journal.
import { configPaperless } from "@/lib/connecteurs/config";
import { env } from "@/lib/env";


/**
 * Version de l'API demandée à Paperless. La 5 est refusée par Paperless 3.5.1 (406 « Invalid version ») ; la 9 renvoie
 * les tâches sous la forme lue ici (`status` en majuscules, `related_document`, `result` en texte). La 10 change ces
 * champs (`result_data`, `related_document_ids`) : ne monter qu'en adaptant `etatTeleversement`.
 */
export const VERSION_API = 9;
export class ErreurPaperless extends Error {
  constructor(
    message: string,
    public readonly temporaire: boolean,
    /** Code HTTP de la réponse de Paperless, quand il y en a une (absent pour une panne réseau ou un délai). */
    public readonly statut?: number,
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
    /** Paperless ne connaît pas (ou plus) cette tâche : pas encore visible juste après l'envoi, ou perdue. */
    | { etat: "inconnue" }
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
  /** Supprime un document puis vide la corbeille de Paperless pour ce document (suppression définitive). */
  supprimerDocument(id: number, signal?: AbortSignal): Promise<void>;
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

export function creerClientPaperless(
  c: { url: string; jeton: string },
  options: { delaiMs?: number } = {},
): ClientPaperless {
  const base = c.url.replace(/\/+$/, "");
  const delaiMs = options.delaiMs ?? DELAI_MS;

  /**
   * Appel HTTP avec délai. Le délai couvre l'appel jusqu'à la fin de `lire` (lecture du corps comprise) ; avec
   * `flux = true` (téléchargement), il ne couvre que l'attente des en-têtes : le corps est ensuite lu sans délai,
   * seule l'annulation de l'appelant reste active.
   */
  async function appeler<T>(
    chemin: string,
    init: RequestInit,
    signal: AbortSignal | undefined,
    lire: (r: Response) => Promise<T>,
    flux = false,
  ): Promise<T> {
    const ctrl = new AbortController();
    let expire = false;
    const minuteur = setTimeout(() => {
      expire = true;
      ctrl.abort();
    }, delaiMs);
    const surAnnulation = () => ctrl.abort();
    signal?.addEventListener("abort", surAnnulation, { once: true });
    if (signal?.aborted) ctrl.abort();
    const nettoyer = () => {
      clearTimeout(minuteur);
      if (!flux) signal?.removeEventListener("abort", surAnnulation);
    };
    // Ni le jeton ni l'URL complète dans les messages : seulement la nature de la panne.
    const panne = (): ErreurPaperless =>
      new ErreurPaperless(
        expire ? "Paperless n'a pas répondu à temps." : signal?.aborted ? "Appel à Paperless interrompu." : "Paperless est injoignable.",
        true,
      );
    try {
      let reponse: Response;
      try {
        reponse = await fetch(`${base}${chemin}`, {
          ...init,
          headers: { ...init.headers, Authorization: `Token ${c.jeton}`, Accept: `application/json; version=${VERSION_API}` },
          signal: ctrl.signal,
        });
      } catch {
        throw panne();
      }
      if (!reponse.ok) {
        await reponse.body?.cancel().catch(() => undefined);
        const temporaire = reponse.status >= 500 || reponse.status === 429;
        throw new ErreurPaperless(`Paperless a répondu ${reponse.status}.`, temporaire, reponse.status);
      }
      if (flux) clearTimeout(minuteur);
      try {
        return await lire(reponse);
      } catch (e) {
        if (e instanceof ErreurPaperless) throw e;
        if (ctrl.signal.aborted) throw panne();
        throw new ErreurPaperless("Réponse inattendue de Paperless.", false);
      }
    } finally {
      nettoyer();
    }
  }

  const json = (r: Response): Promise<unknown> => r.json() as Promise<unknown>;

  return {
    async televerser(f, signal) {
      const form = new FormData();
      form.append("document", new Blob([new Uint8Array(f.contenu)], { type: f.type }), f.nom);
      if (f.titre) form.append("title", f.titre);
      if (f.creeLe) form.append("created", f.creeLe.toISOString());
      const uuid = await appeler("/api/documents/post_document/", { method: "POST", body: form }, signal, json);
      if (typeof uuid !== "string" || !uuid) throw new ErreurPaperless("Réponse inattendue de Paperless.", false);
      return uuid;
    },

    async etatTeleversement(uuid, signal) {
      const brut = await appeler(`/api/tasks/?task_id=${encodeURIComponent(uuid)}`, { method: "GET" }, signal, json);
      // Liste simple (API < 10) ou objet paginé { results } (API >= 10).
      const liste = Array.isArray(brut) ? brut : (brut as { results?: unknown } | null)?.results;
      const t = (Array.isArray(liste) ? liste[0] : undefined) as
        | { status?: string; result?: string | null; related_document?: string | number | null }
        | undefined;
      // Tâche absente de Paperless : pas encore visible, ou perdue. L'appelant décide selon l'ancienneté.
      if (!t) return { etat: "inconnue" };
      const texte = typeof t.result === "string" ? t.result : "";
      // Doublon : reconnu au texte, quel que soit le statut final (SUCCESS ou FAILURE selon la version).
      //  - Paperless 3 (relevé le 03/12/2026) : « Not consuming: It is a duplicate of document #4 », et l'identifiant
      //    du document existant est aussi dans `related_document` : c'est lui qui fait foi quand il est renseigné.
      //  - Versions précédentes : le texte reprend le nom du fichier et le titre (« Facture #12 ») et
      //    `related_document` est vide : l'identifiant est la DERNIÈRE occurrence « (#n) », celle que Paperless
      //    ajoute après le titre du document existant (à défaut, le dernier « #n »).
      if (/duplicate/i.test(texte)) {
        const lie = t.related_document === null || t.related_document === "" ? NaN : Number(t.related_document);
        if (Number.isInteger(lie) && lie > 0) return { etat: "doublon", documentId: lie };
        const trouve = [...texte.matchAll(/\(#(\d+)\)/g)].at(-1) ?? [...texte.matchAll(/#(\d+)/g)].at(-1);
        if (trouve) return { etat: "doublon", documentId: Number(trouve[1]) };
      }
      switch (t.status) {
        case "PENDING":
        case "STARTED":
        case "RETRY":
          return { etat: "en_cours" };
        case "SUCCESS": {
          const id = t.related_document === null || t.related_document === "" ? NaN : Number(t.related_document);
          if (Number.isInteger(id) && id > 0) return { etat: "reussi", documentId: id };
          return { etat: "echec", raison: "Paperless n'a indiqué aucun document pour cette tâche." };
        }
        default:
          return { etat: "echec", raison: texte || (t.status === "REVOKED" ? "tâche annulée" : "échec inconnu") };
      }
    },

    async lireDocument(id, signal) {
      const d = (await appeler(`/api/documents/${id}/`, { method: "GET" }, signal, json)) as {
        id: number;
        title?: string;
        content?: string;
        mime_type?: string;
        created?: string | null;
      } | null;
      if (!d || typeof d !== "object" || typeof d.id !== "number") {
        throw new ErreurPaperless("Réponse inattendue de Paperless.", false);
      }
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
      return appeler(
        `/api/documents/${id}/download/?original=true`,
        { method: "GET" },
        signal,
        async (r) => {
          if (!r.body) throw new ErreurPaperless("Réponse inattendue de Paperless.", false);
          return {
            contenu: r.body,
            type: r.headers.get("content-type") ?? "application/octet-stream",
            nom: nomDepuisEntete(r.headers.get("content-disposition"), `document-${id}`),
          };
        },
        true,
      );
    },

    async supprimerDocument(id, signal) {
      const rien = async () => undefined;
      // Un document déjà absent (404) est considéré comme supprimé : l'opération reste rejouable.
      try {
        await appeler(`/api/documents/${id}/`, { method: "DELETE" }, signal, rien);
      } catch (e) {
        if (!(e instanceof ErreurPaperless && e.statut === 404)) throw e;
      }
      // Paperless 3 met le document à la corbeille : on la vide pour ce seul document.
      try {
        await appeler(
          "/api/trash/",
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ documents: [id], action: "empty" }) },
          signal,
          rien,
        );
      } catch (e) {
        if (!(e instanceof ErreurPaperless && e.statut === 404)) throw e;
      }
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
