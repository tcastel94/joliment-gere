// Client d'Ollama (IA locale du NAS) : embeddings (`/api/embed`, bge-m3, 1024 dimensions) et réponses JSON contraintes
// par un schéma (`/api/chat`, température 0). Ni le prompt ni le contenu des documents ne figurent dans les erreurs
// ou les journaux. `obtenirClientIa()` renvoie le faux client déterministe quand JG_CONNECTEURS_FACTICES=1.
import { z } from "zod";
import { configOllama } from "@/lib/connecteurs/config";
import { env } from "@/lib/env";
// Import circulaire sans risque : factices.ts n'utilise les exports d'ici qu'à l'appel, jamais à l'évaluation.
import { clientIaFactice } from "./factices";

export const DIMENSION_EMBEDDING = 1024; // bge-m3

/**
 * Ollama ne peut pas répondre maintenant : injoignable, délai dépassé, appel interrompu, 5xx, ou configuration
 * (modèle absent : 404 ou 400 « model not found » ; accès refusé : 401/403). Ce n'est jamais la faute de l'élément
 * traité, sauf peut-être pour un délai dépassé (`delai` = true) : un texte peut faire expirer Ollama à chaque essai.
 */
export class ErreurIaIndisponible extends Error {
  /** Vrai seulement si le délai de l'appel a expiré (pas pour une annulation de l'appelant ni une panne franche). */
  readonly delai: boolean;
  /**
   * Ce qui a empêché la réponse, pour le diagnostic en ligne de commande (jamais montré à l'utilisateur) :
   * `delai` (délai de l'appel dépassé), `reseau` (connexion impossible ou coupée, appel interrompu), `serveur`
   * (Ollama a répondu 5xx), `configuration` (modèle absent, accès refusé), `inconnue` (levée hors du client).
   */
  readonly raison: "delai" | "reseau" | "serveur" | "configuration" | "inconnue";
  constructor(message = "L'assistant IA n'est pas disponible.", options: { delai?: boolean; raison?: ErreurIaIndisponible["raison"] } = {}) {
    super(message);
    this.name = "ErreurIaIndisponible";
    this.delai = options.delai ?? false;
    this.raison = options.raison ?? (this.delai ? "delai" : "inconnue");
  }
}
/** Réponse d'Ollama illisible, hors schéma ou de mauvaise dimension. */
export class ErreurIaReponseInvalide extends Error {
  constructor(message = "Réponse inattendue de l'assistant IA.") {
    super(message);
    this.name = "ErreurIaReponseInvalide";
  }
}

export type ClientIa = {
  incorporer(textes: string[], signal?: AbortSignal): Promise<number[][]>;
  discuterJson<T>(p: {
    systeme: string;
    utilisateur: string;
    schema: z.ZodType<T>;
    signal?: AbortSignal;
    delaiMs?: number;
    /** Laisser le modèle réfléchir avant de répondre (bien plus lent : à réserver aux tâches de fond). Défaut : non. */
    reflexion?: boolean;
  }): Promise<T>;
};

const DELAI_DEFAUT_MS = 120_000;

export function creerClientOllama(c: { url: string; modele: string; modeleEmbed: string }): ClientIa {
  const base = c.url.replace(/\/+$/, "");

  /**
   * POST JSON avec délai et annulation ; renvoie la réponse HTTP (statut 2xx garanti), son signal et de quoi
   * fabriquer l'erreur « indisponible » avec la bonne raison.
   */
  async function envoyer(chemin: string, corps: unknown, delaiMs: number, signal?: AbortSignal) {
    const minuteur = AbortSignal.timeout(delaiMs);
    const sig = signal ? AbortSignal.any([signal, minuteur]) : minuteur;
    // Délai dépassé seulement si c'est le minuteur, et non l'appelant, qui a interrompu l'appel.
    const indisponible = (raison: "reseau" | "serveur") => {
      const delai = minuteur.aborted && !signal?.aborted;
      return new ErreurIaIndisponible(undefined, { delai, raison: delai ? "delai" : raison });
    };
    let reponse: Response;
    try {
      reponse = await fetch(`${base}${chemin}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corps),
        signal: sig,
      });
    } catch {
      throw indisponible("reseau");
    }
    if (!reponse.ok) {
      // Le corps d'une erreur d'Ollama est court ({"error": "..."}) ; il n'est jamais journalisé.
      const texte = reponse.status === 400 ? await reponse.text().catch(() => "") : "";
      if (reponse.status !== 400) await reponse.body?.cancel().catch(() => undefined);
      if (reponse.status >= 500) throw indisponible("serveur");
      // Configuration (modèle non installé, accès refusé) : aucun élément n'est en cause, comme une panne.
      if (reponse.status === 404 || reponse.status === 401 || reponse.status === 403 || /model[\s\S]*not found/i.test(texte)) {
        throw new ErreurIaIndisponible("Ollama est mal configuré (modèle absent ou accès refusé).", { raison: "configuration" });
      }
      throw new ErreurIaReponseInvalide(`Ollama a répondu ${reponse.status}.`);
    }
    return { reponse, sig, indisponible };
  }

  /** POST JSON ; renvoie le JSON de la réponse, reçue en une fois. */
  async function poster(chemin: string, corps: unknown, delaiMs: number, signal?: AbortSignal): Promise<unknown> {
    const { reponse, sig, indisponible } = await envoyer(chemin, corps, delaiMs, signal);
    try {
      return await reponse.json();
    } catch {
      if (sig.aborted) throw indisponible("reseau");
      throw new ErreurIaReponseInvalide();
    }
  }

  /**
   * POST JSON vers `/api/chat` en flux (`stream: true`) ; renvoie le texte complet de la réponse (`message.content`
   * de chaque ligne, mis bout à bout ; la réflexion, `message.thinking`, n'est pas lue).
   * Pourquoi un flux : le client HTTP de Node abandonne une requête restée 5 minutes sans le moindre début de
   * réponse, quel que soit notre délai. Un modèle qui réfléchit longtemps avant de répondre dépasse ces 5 minutes ;
   * en flux, Ollama envoie les en-têtes tout de suite puis un morceau à chaque jeton, et seul notre délai compte.
   */
  async function posterFlux(chemin: string, corps: unknown, delaiMs: number, signal?: AbortSignal): Promise<string> {
    const { reponse, indisponible } = await envoyer(chemin, corps, delaiMs, signal);
    if (!reponse.body) throw new ErreurIaReponseInvalide();
    const lecteur = reponse.body.getReader();
    let contenu = "";
    let termine = false;
    const lireLigne = (ligne: string) => {
      if (ligne.trim() === "") return;
      let morceau: { message?: { content?: unknown }; done?: unknown; error?: unknown };
      try {
        morceau = JSON.parse(ligne) as typeof morceau;
      } catch {
        throw new ErreurIaReponseInvalide();
      }
      // Erreur en cours de génération (mémoire de la carte, modèle déchargé) : Ollama l'annonce dans le flux.
      if (morceau.error !== undefined) throw indisponible("serveur");
      if (typeof morceau.message?.content === "string") contenu += morceau.message.content;
      if (morceau.done === true) termine = true;
    };
    const decodeur = new TextDecoder();
    let reste = "";
    try {
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) break;
        reste += decodeur.decode(value, { stream: true });
        const lignes = reste.split("\n");
        reste = lignes.pop() ?? "";
        for (const ligne of lignes) lireLigne(ligne);
      }
      lireLigne(reste + decodeur.decode());
    } catch (e) {
      // On n'attend plus rien d'Ollama : libérer la connexion.
      await lecteur.cancel().catch(() => undefined);
      if (e instanceof ErreurIaIndisponible || e instanceof ErreurIaReponseInvalide) throw e;
      // Flux coupé : délai dépassé, appel interrompu ou connexion perdue.
      throw indisponible("reseau");
    }
    // Flux fermé sans la ligne finale : réponse tronquée, à ne pas prendre pour une réponse complète.
    if (!termine) throw indisponible("reseau");
    return contenu;
  }

  return {
    async incorporer(textes, signal) {
      const brut = (await poster("/api/embed", { model: c.modeleEmbed, input: textes }, DELAI_DEFAUT_MS, signal)) as {
        embeddings?: unknown;
      } | null;
      const v = brut?.embeddings;
      if (
        !Array.isArray(v) ||
        v.length !== textes.length ||
        !v.every((x) => Array.isArray(x) && x.length === DIMENSION_EMBEDDING && x.every((n) => typeof n === "number"))
      ) {
        throw new ErreurIaReponseInvalide("Vecteurs d'Ollama de forme inattendue.");
      }
      return v as number[][];
    },

    async discuterJson({ systeme, utilisateur, schema, signal, delaiMs, reflexion }) {
      const corps = {
        model: c.modele,
        messages: [
          { role: "system", content: systeme },
          { role: "user", content: utilisateur },
        ],
        // Avec réflexion, la réponse arrive en flux (voir `posterFlux`) ; sinon en une fois.
        stream: reflexion === true,
        // Pas de réflexion préalable par défaut : avec un modèle « qui réfléchit » (qwen3.5:9b), elle porte un
        // classement de 0,8 s à 60-100 s et fait expirer les appels. L'appelant peut la demander (`reflexion`) en
        // prévoyant un délai en conséquence ; la réflexion arrive dans `message.thinking`, jamais lu ni journalisé,
        // et la sortie (`message.content`) reste contrainte par le schéma JSON.
        think: reflexion === true,
        format: z.toJSONSchema(schema),
        // Contexte élargi : Ollama charge le modèle avec 8 192 jetons par défaut, trop juste pour 15 passages plus la réponse
        // (prompt tronqué par le début, JSON coupé). 16 384 tient dans les 12 Go de la carte avec qwen3.5:9b.
        options: { temperature: 0, num_ctx: 16384 },
      };
      let contenu: unknown;
      if (reflexion === true) {
        contenu = await posterFlux("/api/chat", corps, delaiMs ?? DELAI_DEFAUT_MS, signal);
      } else {
        const brut = (await poster("/api/chat", corps, delaiMs ?? DELAI_DEFAUT_MS, signal)) as { message?: { content?: unknown } } | null;
        contenu = brut?.message?.content;
      }
      if (typeof contenu !== "string") throw new ErreurIaReponseInvalide();
      let json: unknown;
      try {
        json = JSON.parse(contenu);
      } catch {
        throw new ErreurIaReponseInvalide("La réponse de l'IA n'est pas un JSON valide.");
      }
      const r = schema.safeParse(json);
      if (!r.success) throw new ErreurIaReponseInvalide("La réponse de l'IA ne respecte pas le format attendu.");
      return r.data;
    },
  };
}

/** Faux client si JG_CONNECTEURS_FACTICES=1 (tests, e2e), sinon Ollama. */
export function obtenirClientIa(): ClientIa {
  if (env().JG_CONNECTEURS_FACTICES === "1") return clientIaFactice;
  return creerClientOllama(configOllama());
}
