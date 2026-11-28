// Suivi des tâches planifiées : dernière réussite / dernière erreur, pour le rattrapage au redémarrage.
import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const executionTache = pgTable("execution_tache", {
  nom: text("nom").primaryKey(),
  intervalleMinutes: integer("intervalle_minutes").notNull(),
  derniereReussiteAt: timestamp("derniere_reussite_at", { withTimezone: true }),
  derniereErreur: text("derniere_erreur"),
  derniereErreurAt: timestamp("derniere_erreur_at", { withTimezone: true }),
});
