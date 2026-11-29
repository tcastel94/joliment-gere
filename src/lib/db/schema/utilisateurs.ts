// Table des utilisateurs (deux comptes, mêmes droits) ; e-mail toujours en minuscules.
import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const utilisateur = pgTable(
  "utilisateur",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    nomAffiche: text("nom_affiche").notNull(),
    hashMdp: text("hash_mdp").notNull(),
    theme: text("theme").notNull().default("systeme"),
    echecsConsecutifs: integer("echecs_consecutifs").notNull().default(0),
    /** Secours Claude sans demander à chaque fois (désactivé par défaut, réglage propre à chaque utilisateur). */
    secoursClaudeAuto: boolean("secours_claude_auto").notNull().default(false),
    verrouilleJusqua: timestamp("verrouille_jusqua", { withTimezone: true }),
    creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
    majAt: timestamp("maj_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("utilisateur_theme_valide", sql`${t.theme} in ('clair','sombre','systeme')`),
    check("utilisateur_email_minuscules", sql`${t.email} = lower(${t.email})`),
  ],
);
