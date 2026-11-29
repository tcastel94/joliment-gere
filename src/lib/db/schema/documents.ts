// File d'envoi vers Paperless (`televersement`) et table des documents acceptés par Paperless (`document`).
// Tout fichier (pièce jointe de mail, fichier Drive, dépôt d'un utilisateur) passe par `televersement` ; une fois
// Paperless d'accord, une ligne `document` est créée pour l'indexation ultérieure.
import { customType, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { utilisateur } from "./utilisateurs";

/** Colonne bytea lue et écrite sous forme de Buffer. */
const octets = customType<{ data: Buffer }>({
  dataType: () => "bytea",
});

export const ORIGINES_DOCUMENT = ["piece_jointe", "drive", "depot"] as const;
export const STATUTS_TELEVERSEMENT = ["a_envoyer", "en_cours", "termine", "echec"] as const;

export const document = pgTable("document", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperlessId: integer("paperless_id").notNull().unique(),
  titre: text("titre").notNull(),
  typeMime: text("type_mime").notNull(),
  origine: text("origine", { enum: ORIGINES_DOCUMENT }).notNull(),
  dateDocument: timestamp("date_document", { withTimezone: true }),
  /** Document qui remplace celui-ci (nouvelle version) ; pas de clé étrangère : le lien est purement indicatif. */
  remplacePar: uuid("remplace_par"),
  indexeAt: timestamp("indexe_at", { withTimezone: true }),
  /** Essais d'indexation échoués (3 → `erreur_index` posée, le document n'est plus sélectionné). */
  essaisIndex: integer("essais_index").notNull().default(0),
  erreurIndex: text("erreur_index"),
  creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
});

export const televersement = pgTable(
  "televersement",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    origine: text("origine", { enum: ORIGINES_DOCUMENT }).notNull(),
    /** Identifiant de la source, en texte (uuid de pièce jointe ou de dépôt ; `<drive_id>:<version>` pour Drive). */
    origineId: text("origine_id").notNull(),
    nom: text("nom").notNull(),
    typeMime: text("type_mime").notNull(),
    contenu: octets("contenu"),
    tachePaperless: text("tache_paperless"),
    /** Date du document transmise à Paperless (`created`) : date du mail pour une pièce jointe ; null sinon. */
    dateDocument: timestamp("date_document", { withTimezone: true }),
    statut: text("statut", { enum: STATUTS_TELEVERSEMENT }).notNull().default("a_envoyer"),
    essais: integer("essais").notNull().default(0),
    erreur: text("erreur"),
    documentId: uuid("document_id").references(() => document.id),
    creePar: uuid("cree_par").references(() => utilisateur.id),
    creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
    /** Dernier changement d'état ; pour `en_cours`, c'est l'instant d'envoi à Paperless. */
    majAt: timestamp("maj_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("televersement_origine_unique").on(t.origine, t.origineId)],
);
