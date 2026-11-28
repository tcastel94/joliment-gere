// Priorité de la carte graphique : une question d'utilisateur passe toujours avant l'indexation du worker.
// L'appli réserve l'IA (ligne dans `occupation_ia`, valable 120 s au plus) ; le worker appelle `attendreIaLibre`
// avant chaque appel à Ollama. Une ligne par réservation, donc deux questions simultanées ne se libèrent pas l'une l'autre.
import { randomUUID } from "node:crypto";
import { eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { occupationIa } from "@/lib/db/schema";

const DUREE_RESERVATION_S = 120;

/** Réserve l'IA pour une question ; la fonction renvoyée libère la réservation (idempotente). */
export async function reserverIaPourQuestion(): Promise<() => Promise<void>> {
  const cle = `question:${randomUUID()}`;
  // Nettoyage des réservations périmées au passage.
  await db.delete(occupationIa).where(lt(occupationIa.jusqua, sql`now()`));
  await db
    .insert(occupationIa)
    .values({ cle, jusqua: sql`now() + make_interval(secs => ${DUREE_RESERVATION_S})` })
    .onConflictDoUpdate({ target: occupationIa.cle, set: { jusqua: sql`now() + make_interval(secs => ${DUREE_RESERVATION_S})` } });
  return async () => {
    await db.delete(occupationIa).where(eq(occupationIa.cle, cle));
  };
}

/** Se résout dès qu'aucune question n'occupe l'IA ; rejette si `signal` est déclenché. */
export async function attendreIaLibre(signal: AbortSignal, intervalleMs = 1000): Promise<void> {
  for (;;) {
    signal.throwIfAborted();
    const occupe = await db.select({ cle: occupationIa.cle }).from(occupationIa).where(gt(occupationIa.jusqua, sql`now()`)).limit(1);
    if (occupe.length === 0) return;
    await new Promise<void>((ok, ko) => {
      const fin = () => {
        clearTimeout(minuteur);
        signal.removeEventListener("abort", surAnnulation);
      };
      const minuteur = setTimeout(() => {
        fin();
        ok();
      }, intervalleMs);
      const surAnnulation = () => {
        fin();
        ko(signal.reason ?? new Error("Attente de l'IA interrompue."));
      };
      signal.addEventListener("abort", surAnnulation, { once: true });
    });
  }
}
