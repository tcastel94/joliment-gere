// Préparation globale e2e : recrée la base de test (DATABASE_URL_TEST, lue par playwright.config.ts), applique les migrations, crée les comptes de test.
import path from "node:path";
import { config as lireEnv } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { hacherMotDePasse } from "../../src/lib/auth/motdepasse";
import { verifierBaseDeTest } from "../garde-base-test";
import { TOUS_LES_COMPTES } from "./comptes";

export default async function preparationGlobale(): Promise<void> {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error("DATABASE_URL_TEST est absente : renseignez-la dans .env (voir .env.exemple).");
  // Garde avant « drop schema » : la base principale est lue dans l'environnement ou, à défaut, dans .env (sans l'exporter).
  const fichierEnv: Record<string, string> = {};
  lireEnv({ processEnv: fichierEnv, quiet: true });
  verifierBaseDeTest(url, process.env.DATABASE_URL ?? fichierEnv.DATABASE_URL);
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    const d = drizzle(pool);
    await d.execute(sql`drop schema if exists public cascade`);
    await d.execute(sql`drop schema if exists drizzle cascade`);
    await d.execute(sql`create schema public`);
    await migrate(d, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
    for (const c of TOUS_LES_COMPTES) {
      await d.execute(
        sql`insert into utilisateur (email, nom_affiche, hash_mdp) values (${c.email}, ${c.nom}, ${await hacherMotDePasse(c.mdp)})`,
      );
    }
  } finally {
    await pool.end();
  }
}
