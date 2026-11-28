// Préparation des tests d'intégration : recrée les schémas public et pgboss de DATABASE_URL_TEST et applique les migrations.
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll } from "vitest";
import { verifierBaseDeTest } from "../garde-base-test";

const urlTest = process.env.DATABASE_URL_TEST;
if (!urlTest) {
  throw new Error("DATABASE_URL_TEST est absente : renseignez-la dans .env (voir .env.exemple).");
}
// Les schémas sont supprimés plus bas : jamais sur une base qui n'est pas une base de test distincte de DATABASE_URL.
verifierBaseDeTest(urlTest, process.env.DATABASE_URL);
// Le code applicatif (db, env) doit viser la base de test, avec un environnement minimal valide.
process.env.DATABASE_URL = urlTest;
process.env.JG_CLE_MAITRE ??= Buffer.alloc(32, 7).toString("base64");
process.env.JG_URL_PUBLIQUE ??= "http://127.0.0.1:3100";

beforeAll(async () => {
  const pool = new Pool({ connectionString: urlTest, connectionTimeoutMillis: 5000 });
  try {
    const d = drizzle(pool);
    await d.execute(sql`drop schema if exists public cascade`);
    await d.execute(sql`drop schema if exists drizzle cascade`);
    // File de tâches pg-boss : recréée à la demande par le planificateur, jamais partagée entre fichiers de test.
    await d.execute(sql`drop schema if exists pgboss cascade`);
    await d.execute(sql`create schema public`);
    await migrate(d, { migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });
  } catch (e) {
    throw new Error(`Base de test injoignable ou migration en échec : ${String(e)}. Lancez : docker compose -f compose.dev.yaml up -d`);
  } finally {
    await pool.end();
  }
});

afterAll(async () => {
  const { fermerDb } = await import("@/lib/db");
  await fermerDb();
});
