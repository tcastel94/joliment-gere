// Connexion PostgreSQL (Drizzle + node-postgres), créée à la première utilisation.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

let pool: Pool | undefined;
let instance: NodePgDatabase<typeof schema> | undefined;

function obtenir(): NodePgDatabase<typeof schema> {
  if (!instance) {
    // Les tests d'intégration surchargent l'URL via DATABASE_URL (voir tests/integration/setup.ts).
    pool = new Pool({ connectionString: env().DATABASE_URL });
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
