// Journal d'audit des actions sensibles (connexions, changements de réglages, etc.).
import { bigserial, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const journalAudit = pgTable("journal_audit", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
  utilisateurId: uuid("utilisateur_id"),
  action: text("action").notNull(),
  cible: text("cible"),
  details: jsonb("details").notNull().default({}),
});
