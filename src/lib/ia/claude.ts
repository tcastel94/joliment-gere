// Client Claude (API Anthropic). Deux usages, chacun décidé par le code, jamais par un modèle :
// - le secours de l'assistant : appelé UNIQUEMENT quand Ollama n'a pas pu répondre et que l'utilisateur a donné son
//   accord (ou activé le secours automatique) ;
// - le classement des paiements par carte et des prélèvements (conception du 13/12/2026), seulement si
//   JG_CLASSEMENT_CLAUDE=1 : voir `obtenirClientClaudeClassement` et src/lib/comptes/classement-claude.ts.
// Réponse JSON contrainte par un schéma (sorties structurées), validée par zod.
// Aucune erreur ne contient la clé API, la question ni les extraits : messages fixes uniquement.
// `obtenirClientClaude()` renvoie un faux client déterministe quand JG_CONNECTEURS_FACTICES=1, sinon le vrai client
// si une clé est enregistrée (`pnpm jg:secret anthropic.cle_api`), sinon null (« secours non configuré »).
// `obtenirClientClaudeClassement()` ne renvoie JAMAIS de faux client : les tests injectent le leur.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { configClaude } from "@/lib/connecteurs/config";
import { env } from "@/lib/env";

/** Réponse attendue de l'IA (Ollama comme Claude) : statut, texte avec citations [n], numéros cités. */
export type ReponseIa = { statut: "reponse" | "pas_de_reponse_fiable"; reponse: string; citations: number[] };

export const schemaReponseIa: z.ZodType<ReponseIa> = z.object({
  statut: z.enum(["reponse", "pas_de_reponse_fiable"]),
  reponse: z.string(),
  citations: z.array(z.number().int()),
});

/**
 * `T` est la forme de la réponse attendue : celle de l'assistant par défaut (`ReponseIa`), ou celle d'un classement
 * d'opérations (`ReponseClassements`, src/lib/comptes/classement-ia.ts). Le client lui-même ne dépend pas de `T` :
 * c'est le schéma passé à chaque appel qui contraint et valide la réponse.
 */
export type ClientClaude<T = ReponseIa> = {
  /** Modèle demandé (enregistré dans la question si l'API ne renvoie pas celui qui a réellement répondu). */
  modele: string;
  repondre(p: {
    systeme: string;
    utilisateur: string;
    schema: z.ZodType<T>;
  }): Promise<{ reponse: T; entree: number; sortie: number; modele?: string }>;
};

/** Coût d'un appel en microdollars : 4 µ$ par jeton d'entrée, 20 µ$ par jeton de sortie. */
export function coutMicrodollars(entree: number, sortie: number): number {
  return entree * 4 + sortie * 20;
}

/** Erreur d'un appel facturé : porte la consommation pour qu'elle soit quand même comptée dans le plafond. */
export class ErreurClaudeFacturee extends Error {
  constructor(
    message: string,
    readonly entree: number,
    readonly sortie: number,
  ) {
    super(message);
    this.name = "ErreurClaudeFacturee";
  }
}
/** Claude a refusé de répondre (stop_reason « refusal »). */
export class ErreurClaudeRefus extends ErreurClaudeFacturee {
  constructor(entree: number, sortie: number) {
    super("Claude a refusé de répondre à cette question.", entree, sortie);
    this.name = "ErreurClaudeRefus";
  }
}
/** Réponse de Claude illisible ou hors schéma. */
export class ErreurClaudeReponseInvalide extends ErreurClaudeFacturee {
  constructor(entree: number, sortie: number) {
    super("Réponse inattendue de Claude.", entree, sortie);
    this.name = "ErreurClaudeReponseInvalide";
  }
}
/** API injoignable, clé refusée, quota, erreur serveur… (message fixe, jamais le détail renvoyé par l'API). */
export class ErreurClaudeIndisponible extends Error {
  constructor(message = "Claude n'est pas disponible pour le moment.") {
    super(message);
    this.name = "ErreurClaudeIndisponible";
  }
}

/** Traduit une erreur du SDK en message fixe, sans reprendre son texte (qui peut citer la requête). */
function erreurFixe(e: unknown): ErreurClaudeIndisponible {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return new ErreurClaudeIndisponible("La clé API de Claude est refusée.");
  }
  if (e instanceof Anthropic.RateLimitError) return new ErreurClaudeIndisponible("Claude est saturé ou le quota est atteint.");
  if (e instanceof Anthropic.APIConnectionError) return new ErreurClaudeIndisponible("Claude est injoignable.");
  if (e instanceof Anthropic.APIError && typeof e.status === "number") {
    return new ErreurClaudeIndisponible(`Claude a répondu ${e.status}.`);
  }
  return new ErreurClaudeIndisponible();
}

/** Mots-clés JSON schema non pris en charge par les sorties structurées (bornes numériques, longueurs, $schema). */
const CLES_NON_PRISES = new Set(["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength"]);

/** Retire récursivement les mots-clés non pris en charge ; les bornes sont de toute façon revérifiées par zod. */
function schemaPourClaude(valeur: unknown): unknown {
  if (Array.isArray(valeur)) return valeur.map(schemaPourClaude);
  if (valeur !== null && typeof valeur === "object") {
    return Object.fromEntries(
      Object.entries(valeur).filter(([cle]) => !CLES_NON_PRISES.has(cle)).map(([cle, v]) => [cle, schemaPourClaude(v)]),
    );
  }
  return valeur;
}

export function creerClientClaude<T = ReponseIa>(c: {
  cleApi: string;
  modele: string;
  /** Tests uniquement : fetch de remplacement et nombre de nouvelles tentatives du SDK. */
  fetch?: typeof fetch;
  essais?: number;
}): ClientClaude<T> {
  const client = new Anthropic({ apiKey: c.cleApi, maxRetries: c.essais ?? 2, timeout: 120_000, fetch: c.fetch });
  return {
    modele: c.modele,
    async repondre({ systeme, utilisateur, schema }) {
      let message: Anthropic.Beta.Messages.BetaMessage;
      try {
        message = await client.beta.messages.create({
          model: c.modele,
          max_tokens: 4000,
          betas: ["server-side-fallback-2026-07-01"],
          // Secours côté serveur : si le modèle décline, l'API essaie la chaîne de repli par défaut.
          fallbacks: "default",
          // Pas de `thinking` : le modèle décide seul (thinking désactivé ou budget_tokens → 400 sur ce modèle).
          output_config: {
            effort: "medium",
            format: { type: "json_schema", schema: schemaPourClaude(z.toJSONSchema(schema)) as Record<string, unknown> },
          },
          system: systeme,
          messages: [{ role: "user", content: utilisateur }],
        });
      } catch (e) {
        throw erreurFixe(e);
      }
      const entree = message.usage.input_tokens;
      const sortie = message.usage.output_tokens;
      if (message.stop_reason === "refusal") throw new ErreurClaudeRefus(entree, sortie);
      const texte = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      let json: unknown;
      try {
        json = JSON.parse(texte);
      } catch {
        throw new ErreurClaudeReponseInvalide(entree, sortie);
      }
      const r = schema.safeParse(json);
      if (!r.success) throw new ErreurClaudeReponseInvalide(entree, sortie);
      return { reponse: r.data, entree, sortie, modele: message.model };
    },
  };
}

/** Faux client (JG_CONNECTEURS_FACTICES=1) : réponse fixe citant l'extrait [1], 1 000 jetons d'entrée, 100 de sortie. */
export function clientClaudeFactice(modele: string): ClientClaude {
  return {
    modele,
    async repondre({ schema }) {
      // Réponse au format de l'assistant : un autre schéma (classement) la refuse, ce faux client n'est pas fait pour lui.
      const reponse = schema.parse({ statut: "reponse", reponse: "D'après l'extrait [1] (réponse de Claude).", citations: [1] });
      return { reponse, entree: 1000, sortie: 100 };
    },
  };
}

/** Faux client en test, vrai client si une clé API est enregistrée, sinon null (secours non configuré). */
export async function obtenirClientClaude(): Promise<ClientClaude | null> {
  if (env().JG_CONNECTEURS_FACTICES === "1") return clientClaudeFactice(env().JG_CLAUDE_MODELE);
  const config = await configClaude();
  return config ? creerClientClaude({ cleApi: config.cleApi, modele: config.modele }) : null;
}

/**
 * Client Claude du classement des opérations, ou null si rien ne doit sortir : JG_CLASSEMENT_CLAUDE différente de « 1 »
 * (éteint par défaut), connecteurs factices (tests : jamais d'appel réel ni de faux client implicite), ou aucune clé
 * API enregistrée. Modèle : JG_CLAUDE_MODELE_CLASSEMENT, sinon celui de l'assistant.
 */
export async function obtenirClientClaudeClassement<T>(): Promise<ClientClaude<T> | null> {
  const e = env();
  if (e.JG_CLASSEMENT_CLAUDE !== "1" || e.JG_CONNECTEURS_FACTICES === "1") return null;
  const config = await configClaude();
  return config ? creerClientClaude<T>({ cleApi: config.cleApi, modele: e.JG_CLAUDE_MODELE_CLASSEMENT ?? config.modele }) : null;
}
