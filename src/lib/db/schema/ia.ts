// Occupation de l'IA locale (carte graphique partagée entre l'appli et le worker) : une ligne par question en cours,
// valable jusqu'à `jusqua` (expiration automatique si l'appli s'arrête avant de libérer).
import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const occupationIa = pgTable("occupation_ia", {
  cle: text("cle").primaryKey(),
  jusqua: timestamp("jusqua", { withTimezone: true }).notNull(),
});
