// Crédits immobiliers et leurs échéances calculées (Bloc 2a).
// Montants en centimes entiers ; taux annuel en millièmes de pour cent (1,35 % = 1350).
import { integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { bien } from "./comptes";
import { document } from "./documents";

export const TYPES_DIFFERE = ["aucun", "partiel", "total"] as const;
export const ETATS_CREDIT = ["a_valider", "valide"] as const;

export const credit = pgTable("credit", {
  id: uuid("id").primaryKey().defaultRandom(),
  libelle: text("libelle").notNull(),
  bienId: uuid("bien_id").references(() => bien.id),
  banque: text("banque").notNull(),
  capitalCentimes: integer("capital_centimes").notNull(),
  tauxPcm: integer("taux_pcm").notNull(),
  dureeMois: integer("duree_mois").notNull(),
  debutAt: timestamp("debut_at", { withTimezone: true }).notNull(),
  differeMois: integer("differe_mois").notNull().default(0),
  differeType: text("differe_type", { enum: TYPES_DIFFERE }).notNull().default("aucun"),
  /** Mensualité hors assurance. */
  mensualiteCentimes: integer("mensualite_centimes").notNull(),
  /** Assurance, par mois. */
  assuranceCentimes: integer("assurance_centimes").notNull().default(0),
  repereCrdCentimes: integer("repere_crd_centimes"),
  repereAt: timestamp("repere_at", { withTimezone: true }),
  etat: text("etat", { enum: ETATS_CREDIT }).notNull(),
  documentId: uuid("document_id").references(() => document.id),
  creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
});

export const echeanceCredit = pgTable(
  "echeance_credit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    creditId: uuid("credit_id")
      .notNull()
      .references(() => credit.id, { onDelete: "cascade" }),
    /** Premier du mois, à minuit heure de Paris. */
    mois: timestamp("mois", { withTimezone: true }).notNull(),
    capitalCentimes: integer("capital_centimes").notNull(),
    interetsCentimes: integer("interets_centimes").notNull(),
    assuranceCentimes: integer("assurance_centimes").notNull(),
    restantDuCentimes: integer("restant_du_centimes").notNull(),
    origine: text("origine", { enum: ["calcul"] as const }).notNull(),
  },
  (t) => [unique("echeance_credit_credit_mois_unique").on(t.creditId, t.mois)],
);
