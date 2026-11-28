// Tâche « indexation » : fragmente et vectorise les mails « foyer » et les documents Paperless pour l'assistant.
// Toutes les 5 min, 50 sources au plus (mails foyer et documents non remplacés sans `indexe_at`, plus récents d'abord).
// Ordre d'une exécution :
//  1. nettoyage (sans IA) : un mail qui n'est plus « foyer » (écarté depuis) perd ses fragments et son `indexe_at` ;
//     un document remplacé perd ses fragments ;
//  2. indexation source par source, chacune dans sa transaction (voir src/lib/index/indexer.ts).
// Pannes : Ollama injoignable → on arrête les appels à l'IA ; Paperless en panne temporaire → on ne lit plus de
// document. Dans les deux cas, l'exécution se termine par une erreur au message fixe (jamais un succès silencieux)
// et ne compte aucun essai. Paperless non configuré : documents laissés pour plus tard, sans erreur.
// Isolation : réponse invalide d'Ollama ou erreur inattendue sur UNE source → un essai (`essais_index`) pour elle
// seule ; au 3e, `erreur_index` est posée (message fixe), elle n'est plus sélectionnée mais reste visible.
// Idempotente. Journaux : identifiants seuls.
import { and, asc, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { document, fragment, mail } from "@/lib/db/schema";
import { ErreurIaIndisponible, obtenirClientIa, type ClientIa } from "@/lib/ia/ollama";
import { indexerSource, type SourceAIndexer } from "@/lib/index/indexer";
import { obtenirClientPaperless, type ClientPaperless } from "@/lib/paperless/client";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_INDEXATION = "indexation";
export const INTERVALLE_INDEXATION_MINUTES = 5;
export const SOURCES_MAX_PAR_PASSAGE = 50;
export const ESSAIS_INDEX_MAX = 3;
export const MESSAGE_INDEXATION_OLLAMA = "Ollama injoignable : indexation reportée";
export const MESSAGE_INDEXATION_PAPERLESS = "Paperless injoignable : indexation reportée";
export const MESSAGE_ERREUR_INDEX = "Indexation impossible.";

/** Compte un essai échoué pour cette source ; au 3e, `erreur_index` est posée et elle n'est plus sélectionnée. */
async function noterEssai(s: SourceAIndexer): Promise<void> {
  try {
    const t = s.type === "mail" ? mail : document;
    await db
      .update(t)
      .set({
        essaisIndex: sql`${t.essaisIndex} + 1`,
        erreurIndex: sql`case when ${t.essaisIndex} + 1 >= ${ESSAIS_INDEX_MAX} then ${MESSAGE_ERREUR_INDEX} else ${t.erreurIndex} end`,
      })
      .where(eq(t.id, s.id));
  } catch {
    console.error(`[indexation] essai non enregistré pour ${s.type} ${s.id}`);
  }
}

/** Fragments des mails écartés et des documents remplacés : supprimés sans aucun appel à l'IA. */
async function nettoyer(): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(fragment).where(sql`${fragment.mailId} in (select id from ${mail} where ${mail.statut} <> 'foyer')`);
    await tx.update(mail).set({ indexeAt: null }).where(and(ne(mail.statut, "foyer"), isNotNull(mail.indexeAt)));
    await tx.delete(fragment).where(sql`${fragment.documentId} in (select id from ${document} where ${document.remplacePar} is not null)`);
  });
}

/** Sources à indexer : les plus récentes d'abord, 50 au plus, mails et documents confondus. */
async function selectionner(): Promise<SourceAIndexer[]> {
  const cleMail = sql<Date>`coalesce(${mail.dateMail}, ${mail.creeAt})`;
  const cleDoc = sql<Date>`coalesce(${document.dateDocument}, ${document.creeAt})`;
  const mails = await db
    .select({ id: mail.id, cle: cleMail })
    .from(mail)
    .where(and(eq(mail.statut, "foyer"), isNull(mail.indexeAt), isNull(mail.erreurIndex)))
    .orderBy(desc(cleMail), asc(mail.id))
    .limit(SOURCES_MAX_PAR_PASSAGE);
  const documents = await db
    .select({ id: document.id, cle: cleDoc })
    .from(document)
    .where(and(isNull(document.remplacePar), isNull(document.indexeAt), isNull(document.erreurIndex)))
    .orderBy(desc(cleDoc), asc(document.id))
    .limit(SOURCES_MAX_PAR_PASSAGE);
  return [
    ...mails.map((m) => ({ type: "mail" as const, id: m.id, cle: new Date(m.cle).getTime() })),
    ...documents.map((d) => ({ type: "document" as const, id: d.id, cle: new Date(d.cle).getTime() })),
  ]
    .sort((a, b) => b.cle - a.cle)
    .slice(0, SOURCES_MAX_PAR_PASSAGE)
    .map(({ type, id }) => ({ type, id }));
}

export function creerTacheIndexation(
  opts: { ia?: () => ClientIa; paperless?: () => Promise<ClientPaperless | null> } = {},
): DefinitionTache {
  return {
    nom: NOM_INDEXATION,
    intervalleMinutes: INTERVALLE_INDEXATION_MINUTES,
    async executer({ signal }) {
      await nettoyer();
      if (signal.aborted) return;
      const sources = await selectionner();
      if (sources.length === 0) return;
      const ia = (opts.ia ?? obtenirClientIa)();
      const paperless = await (opts.paperless ?? obtenirClientPaperless)();
      let iaInjoignable = false;
      let paperlessInjoignable = false;
      for (const s of sources) {
        if (signal.aborted) return;
        if (iaInjoignable) break;
        if (s.type === "document" && paperlessInjoignable) continue;
        try {
          const r = await indexerSource(s, { ia, paperless }, signal);
          if (r === "reporte" && paperless) paperlessInjoignable = true;
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof ErreurIaIndisponible) {
            iaInjoignable = true;
          } else {
            console.error(`[indexation] échec pour ${s.type} ${s.id}`);
            await noterEssai(s);
          }
        }
      }
      if (iaInjoignable) throw new Error(MESSAGE_INDEXATION_OLLAMA);
      if (paperlessInjoignable) throw new Error(MESSAGE_INDEXATION_PAPERLESS);
    },
  };
}

export const indexation = creerTacheIndexation();
