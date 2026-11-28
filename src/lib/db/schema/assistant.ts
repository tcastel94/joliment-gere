// Assistant documentaire : questions posées (auteur, texte, réponse, sources citées, modèle, envoi à Anthropic ou non,
// coût) et consommation mensuelle de l'API Claude (mois « AAAA-MM » en heure de Paris, microdollars) pour le plafond.
// Le texte de la question et la réponse ne quittent jamais cette table : ni journaux système, ni journal d'audit.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { utilisateur } from "./utilisateurs";

export const ETATS_QUESTION = ["repondue", "rien_trouve", "secours_propose", "secours_refuse", "erreur"] as const;
export type EtatQuestion = (typeof ETATS_QUESTION)[number];

/** Source citée enregistrée avec la question (le numéro est sa position dans ce tableau + 1). */
export type SourceEnregistree = { fragmentId: string; type: "mail" | "document"; id: string };

export const question = pgTable(
  "question",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    utilisateurId: uuid("utilisateur_id")
      .notNull()
      .references(() => utilisateur.id, { onDelete: "cascade" }),
    texte: text("texte").notNull(),
    /** « erreur » dès la création : une réponse interrompue (arrêt, plantage) ne reste jamais « en cours ». */
    etat: text("etat", { enum: ETATS_QUESTION }).notNull().default("erreur"),
    reponse: text("reponse"),
    sources: jsonb("sources").$type<SourceEnregistree[]>().notNull().default([]),
    modele: text("modele"),
    /** Vrai dès que la question et des extraits ont été envoyés à Anthropic (même si la réponse est écartée). */
    envoiExterne: boolean("envoi_externe").notNull().default(false),
    coutMicrodollars: integer("cout_microdollars").notNull().default(0),
    creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
    repondueAt: timestamp("repondue_at", { withTimezone: true }),
  },
  (t) => [
    check("question_etat_valide", sql`${t.etat} in ('repondue','rien_trouve','secours_propose','secours_refuse','erreur')`),
    index("question_utilisateur_cree").on(t.utilisateurId, t.creeAt),
  ],
);

export const consommationClaude = pgTable("consommation_claude", {
  /** « AAAA-MM », mois en heure de Paris. */
  mois: text("mois").primaryKey(),
  coutMicrodollars: bigint("cout_microdollars", { mode: "number" }).notNull().default(0),
});
