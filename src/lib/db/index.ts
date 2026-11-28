// Connexion PostgreSQL (Drizzle + node-postgres), créée à la première utilisation.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import { resumerErreur } from "@/worker/resume-erreur";
import * as schema from "./schema";

/** Délai maximal pour ouvrir une connexion : base arrêtée ou injoignable → échec rapide au lieu d'une attente sans fin. */
export const DELAI_CONNEXION_MS = 5_000;

let pool: Pool | undefined;
let instance: NodePgDatabase<typeof schema> | undefined;

function obtenir(): NodePgDatabase<typeof schema> {
  if (!instance) {
    // Les tests d'intégration surchargent l'URL via DATABASE_URL (voir tests/integration/setup.ts).
    pool = new Pool({ connectionString: env().DATABASE_URL, connectionTimeoutMillis: DELAI_CONNEXION_MS });
    // Connexion inactive coupée par le serveur (redémarrage, jour rouge) : sans écouteur, l'erreur ferait planter le
    // processus. On n'en journalise que le résumé (jamais l'objet client, qui contient l'URL et le mot de passe) ;
    // le pool écarte la connexion morte et en rouvre une à la demande.
    pool.on("error", (e) => console.error(`[base] connexion inactive perdue : ${resumerErreur(e)}`));
    instance = drizzle(pool, { schema });
  }
  return instance;
}

/** Accès paresseux à la base : `db.select()...` ouvre la connexion au premier appel. */
export const db = new Proxy({} as NodePgDatabase<typeof schema>, {
  get(_cible, prop) {
    const reel = obtenir();
    const valeur = Reflect.get(reel, prop, reel);
    return typeof valeur === "function" ? valeur.bind(reel) : valeur;
  },
});

/** Ferme proprement le pool (arrêt de l'appli, fin des tests). */
export async function fermerDb(): Promise<void> {
  const p = pool;
  pool = undefined;
  instance = undefined;
  await p?.end();
}
