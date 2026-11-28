// Secrets applicatifs chiffrés (AES-256-GCM) : seule la valeur chiffrée est stockée.
import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const secret = pgTable("secret", {
  nom: text("nom").primaryKey(),
  valeurChiffree: text("valeur_chiffree").notNull(),
  majAt: timestamp("maj_at", { withTimezone: true }).notNull().defaultNow(),
});
