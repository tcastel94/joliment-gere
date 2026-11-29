// Fragments de texte indexés pour l'assistant documentaire : chaque mail « foyer » et chaque document Paperless est
// découpé en morceaux d'environ 1 200 caractères, vectorisés par Ollama (bge-m3, 1 024 dimensions) et stockés ici.
// - `vecteur` : recherche par similarité cosinus (index HNSW pgvector) ;
// - `recherche` : colonne générée `tsvector` français pour la recherche par mots (index GIN).
// Un fragment appartient soit à un mail, soit à un document (contrainte), et disparaît avec sa source.
import { sql } from "drizzle-orm";
import { check, customType, index, integer, pgTable, text, timestamp, unique, uuid, vector } from "drizzle-orm/pg-core";
import { document } from "./documents";
import { mail } from "./mails";

/** Colonne tsvector (lecture seule : elle est générée par PostgreSQL). */
const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export const TYPES_SOURCE_FRAGMENT = ["mail", "document"] as const;
/** Dimension des vecteurs (bge-m3) ; doit rester égale à DIMENSION_EMBEDDING de src/lib/ia/ollama.ts. */
export const DIMENSION_VECTEUR = 1024;

export const fragment = pgTable(
  "fragment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceType: text("source_type", { enum: TYPES_SOURCE_FRAGMENT }).notNull(),
    mailId: uuid("mail_id").references(() => mail.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => document.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    texte: text("texte").notNull(),
    vecteur: vector("vecteur", { dimensions: DIMENSION_VECTEUR }).notNull(),
    recherche: tsvector("recherche").generatedAlwaysAs(sql`to_tsvector('french', texte)`),
    /** Date du mail ou du document (pour trier ou filtrer les résultats). */
    dateSource: timestamp("date_source", { withTimezone: true }),
  },
  (t) => [
    // NULLS NOT DISTINCT : sans cela, deux lignes (mail, id, NULL, 0) ne seraient jamais considérées comme doublons.
    unique("fragment_source_position_unique").on(t.sourceType, t.mailId, t.documentId, t.position).nullsNotDistinct(),
    check(
      "fragment_source_coherente",
      sql`(${t.sourceType} = 'mail' and ${t.mailId} is not null and ${t.documentId} is null)
        or (${t.sourceType} = 'document' and ${t.documentId} is not null and ${t.mailId} is null)`,
    ),
    index("fragment_vecteur_hnsw").using("hnsw", t.vecteur.op("vector_cosine_ops")),
    index("fragment_recherche_gin").using("gin", t.recherche),
  ],
);
