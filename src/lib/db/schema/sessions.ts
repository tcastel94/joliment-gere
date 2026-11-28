// Table des sessions : l'identifiant est le SHA-256 (hex) du jeton, jamais le jeton lui-même.
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { utilisateur } from "./utilisateurs";

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  utilisateurId: uuid("utilisateur_id")
    .notNull()
    .references(() => utilisateur.id, { onDelete: "cascade" }),
  appareil: text("appareil").notNull(),
  creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
  derniereActiviteAt: timestamp("derniere_activite_at", { withTimezone: true }).notNull().defaultNow(),
  expireAt: timestamp("expire_at", { withTimezone: true }).notNull(),
});
