// État de santé de l'appli (base joignable, worker vivant d'après son battement) ; aucune donnée personnelle.
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { executionTache } from "@/lib/db/schema";
import { NOM_BATTEMENT } from "@/worker/taches/battement";

/** Au-delà de ce délai sans battement réussi (deux intervalles de 5 min), le worker est considéré en retard. */
export const SEUIL_RETARD_WORKER_MS = 10 * 60_000;
/** Délai maximal accordé à la base pour répondre. */
export const DELAI_BASE_MS = 2_000;

export type CorpsSante =
  | { etat: "ok"; base: "ok"; worker: "ok" | "en_retard" }
  | { etat: "ko"; base: "ko"; worker: "inconnu" };

export type EtatSante = { statut: 200 | 503; corps: CorpsSante };

/** Lit en base la dernière réussite du battement (null si jamais réussi). */
export async function lireDernierBattement(): Promise<Date | null> {
  const [ligne] = await db
    .select({ derniereReussiteAt: executionTache.derniereReussiteAt })
    .from(executionTache)
    .where(eq(executionTache.nom, NOM_BATTEMENT));
  return ligne?.derniereReussiteAt ?? null;
}

/** Rejette si la promesse n'aboutit pas dans le délai. */
function avecDelai<T>(promesse: Promise<T>, delaiMs: number): Promise<T> {
  let minuteur: NodeJS.Timeout | undefined;
  const expiration = new Promise<never>((_, rejeter) => {
    minuteur = setTimeout(() => rejeter(new Error("délai dépassé")), delaiMs);
  });
  return Promise.race([promesse, expiration]).finally(() => clearTimeout(minuteur));
}

/** Calcule l'état de santé à l'instant `maintenant` ; `lireBattement` est injectable pour les tests. */
export async function etatSante(
  maintenant: Date,
  lireBattement: () => Promise<Date | null> = lireDernierBattement,
): Promise<EtatSante> {
  let dernier: Date | null;
  try {
    dernier = await avecDelai(lireBattement(), DELAI_BASE_MS);
  } catch {
    return { statut: 503, corps: { etat: "ko", base: "ko", worker: "inconnu" } };
  }
  const aLHeure = dernier !== null && maintenant.getTime() - dernier.getTime() <= SEUIL_RETARD_WORKER_MS;
  return { statut: 200, corps: { etat: "ok", base: "ok", worker: aLHeure ? "ok" : "en_retard" } };
}
