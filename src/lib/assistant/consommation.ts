// Consommation mensuelle de l'API Claude (plafond de dépense, spec §8) : un total par mois « AAAA-MM » en heure de
// Paris, en microdollars (entiers). Ajout additif par upsert ; lecture pour la vérification du plafond avant chaque
// appel et pour l'alerte (≥ 80 % du plafond).
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { consommationClaude } from "@/lib/db/schema";
import { ZONE_PARIS } from "@/lib/dates";
import { env } from "@/lib/env";

/** Part du plafond à partir de laquelle l'alerte s'affiche. */
export const SEUIL_ALERTE = 0.8;

type Executeur = Pick<typeof db, "insert" | "select">;

/** Mois « AAAA-MM » de `instant` en heure de Paris. */
export function moisParis(instant: Date): string {
  return format(new TZDate(instant, ZONE_PARIS), "yyyy-MM");
}

/** Plafond mensuel en microdollars (JG_PLAFOND_CLAUDE_MICRODOLLARS, le même que celui de configClaude). */
export function plafondMensuel(): number {
  return env().JG_PLAFOND_CLAUDE_MICRODOLLARS;
}

/** Total dépensé pour le mois de `maintenant` (0 si rien). */
export async function consommationDuMois(maintenant = new Date(), ex: Executeur = db): Promise<number> {
  const [l] = await ex
    .select({ cout: consommationClaude.coutMicrodollars })
    .from(consommationClaude)
    .where(eq(consommationClaude.mois, moisParis(maintenant)));
  return l?.cout ?? 0;
}

/** Ajoute `cout` au mois de `maintenant` (upsert additif, sans course entre deux appels simultanés). */
export async function ajouterConsommation(cout: number, maintenant = new Date(), ex: Executeur = db): Promise<void> {
  await ex
    .insert(consommationClaude)
    .values({ mois: moisParis(maintenant), coutMicrodollars: cout })
    .onConflictDoUpdate({
      target: consommationClaude.mois,
      set: { coutMicrodollars: sql`${consommationClaude.coutMicrodollars} + excluded.cout_microdollars` },
    });
}
