// Préparation globale e2e : recrée la base de test (DATABASE_URL_TEST, lue par playwright.config.ts), applique les migrations, crée les comptes de test.
import path from "node:path";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { hacherMotDePasse } from "../../src/lib/auth/motdepasse";
import { COMPTE_VERROU, COMPTES_TEST } from "./comptes";

export default async function preparationGlobale(): Promise<void> {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error("DATABASE_URL_TEST est absente : renseignez-la dans .env (voir .env.exemple).");
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    const d = drizzle(pool);
    await d.execute(sql`drop schema if exists public cascade`);
    await d.execute(sql`drop schema if exists drizzle cascade`);
    await d.execute(sql`create schema public`);
    await migrate(d, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
    for (const c of [...Object.values(COMPTES_TEST), COMPTE_VERROU]) {
      await d.execute(
        sql`insert into utilisateur (email, nom_affiche, hash_mdp) values (${c.email}, ${c.nom}, ${await hacherMotDePasse(c.mdp)})`,
      );
    }
  } finally {
    await pool.end();
  }
}
