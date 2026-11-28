// Copie du Drive : une ligne par fichier vu dans le Drive du foyer (lecture seule, compte de service). La ligne
// garde la dernière version connue ; `televersement_id` est celui de la version en cours d'envoi à Paperless et
// `document_id` le document de la version actuellement dans Paperless (il reste l'ancien tant que la nouvelle
// version n'est pas terminée).
import { bigint, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { document, televersement } from "./documents";

export const STATUTS_FICHIER_DRIVE = ["a_envoyer", "envoye", "non_pris_en_charge", "erreur"] as const;

export const fichierDrive = pgTable("fichier_drive", {
  driveId: text("drive_id").primaryKey(),
  nom: text("nom").notNull(),
  /** Chemin complet reconstruit depuis les dossiers parents, nom du fichier compris. */
  chemin: text("chemin").notNull(),
  typeMime: text("type_mime").notNull(),
  md5: text("md5"),
  version: text("version").notNull(),
  modifieAt: timestamp("modifie_at", { withTimezone: true }).notNull(),
  taille: bigint("taille", { mode: "number" }),
  statut: text("statut", { enum: STATUTS_FICHIER_DRIVE }).notNull(),
  erreur: text("erreur"),
  /** Instant de la dernière erreur de téléchargement (nouvel essai au bout de 24 h). */
  erreurAt: timestamp("erreur_at", { withTimezone: true }),
  televersementId: uuid("televersement_id").references(() => televersement.id),
  documentId: uuid("document_id").references(() => document.id),
  vuAt: timestamp("vu_at", { withTimezone: true }).notNull(),
});
