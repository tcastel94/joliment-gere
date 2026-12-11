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
  constructor(message = "L'assistant IA n'est pas disponible.", options: { delai?: boolean } = {}) {
    super(message);
    this.name = "ErreurIaIndisponible";
    this.delai = options.delai ?? false;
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

  /** POST JSON avec délai et annulation ; renvoie le JSON de la réponse. */
  async function poster(chemin: string, corps: unknown, delaiMs: number, signal?: AbortSignal): Promise<unknown> {
    const minuteur = AbortSignal.timeout(delaiMs);
    const sig = signal ? AbortSignal.any([signal, minuteur]) : minuteur;
    // Délai dépassé seulement si c'est le minuteur, et non l'appelant, qui a interrompu l'appel.
    const indisponible = () => new ErreurIaIndisponible(undefined, { delai: minuteur.aborted && !signal?.aborted });
    let reponse: Response;
    try {
      reponse = await fetch(`${base}${chemin}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corps),
        signal: sig,
      });
    } catch {
      throw indisponible();
    }
    if (!reponse.ok) {
      // Le corps d'une erreur d'Ollama est court ({"error": "..."}) ; il n'est jamais journalisé.
      const texte = reponse.status === 400 ? await reponse.text().catch(() => "") : "";
      if (reponse.status !== 400) await reponse.body?.cancel().catch(() => undefined);
      if (reponse.status >= 500) throw indisponible();
      // Configuration (modèle non installé, accès refusé) : aucun élément n'est en cause, comme une panne.
      if (reponse.status === 404 || reponse.status === 401 || reponse.status === 403 || /model[\s\S]*not found/i.test(texte)) {
        throw new ErreurIaIndisponible("Ollama est mal configuré (modèle absent ou accès refusé).");
      }
      throw new ErreurIaReponseInvalide(`Ollama a répondu ${reponse.status}.`);
    }
    try {
      return await reponse.json();
    } catch {
      if (sig.aborted) throw indisponible();
      throw new ErreurIaReponseInvalide();
    }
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
      const brut = (await poster(
        "/api/chat",
        {
          model: c.modele,
          messages: [
            { role: "system", content: systeme },
            { role: "user", content: utilisateur },
          ],
          stream: false,
          // Pas de réflexion préalable par défaut : avec un modèle « qui réfléchit » (qwen3.5:9b), elle porte un
          // classement de 0,8 s à 60-100 s et fait expirer les appels. L'appelant peut la demander (`reflexion`) en
          // prévoyant un délai en conséquence ; la réflexion arrive dans `message.thinking`, jamais lu ni journalisé,
          // et la sortie (`message.content`) reste contrainte par le schéma JSON.
          think: reflexion === true,
          format: z.toJSONSchema(schema),
          // Contexte élargi : Ollama charge le modèle avec 8 192 jetons par défaut, trop juste pour 15 passages plus la réponse
          // (prompt tronqué par le début, JSON coupé). 16 384 tient dans les 12 Go de la carte avec qwen3.5:9b.
          options: { temperature: 0, num_ctx: 16384 },
        },
        delaiMs ?? DELAI_DEFAUT_MS,
        signal,
      )) as { message?: { content?: unknown } } | null;
      const contenu = brut?.message?.content;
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
