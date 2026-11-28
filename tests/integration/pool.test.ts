// Tests d'intégration du pool PostgreSQL : une connexion inactive coupée par le serveur (redémarrage de la base, jour
// rouge) est journalisée en résumé sans faire planter le processus, et le pool reste utilisable ensuite.
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterEach, expect, test, vi } from "vitest";
import { db } from "@/lib/db";

afterEach(() => {
  vi.restoreAllMocks();
});

test("connexion inactive coupée côté serveur → erreur résumée dans le journal, pool toujours utilisable", async () => {
  const journal = vi.spyOn(console, "error").mockImplementation(() => {});
  // Une seule connexion ouverte, rendue au pool (inactive) après la requête.
  const { rows } = await db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = rows[0]?.pid;
  expect(pid).toBeTypeOf("number");

  const admin = new Client({ connectionString: process.env.DATABASE_URL_TEST });
  await admin.connect();
  try {
    await admin.query("select pg_terminate_backend($1)", [pid]);
  } finally {
    await admin.end();
  }

  await vi.waitFor(() => expect(journal).toHaveBeenCalled(), { timeout: 5_000 });
  const ligne = String(journal.mock.calls[0]?.[0]);
  expect(ligne).toMatch(/^\[base\] connexion inactive perdue : error: terminating connection/);
  // Le pool ouvre une nouvelle connexion à la demande.
  const apres = await db.execute<{ un: number }>(sql`select 1 as un`);
  expect(apres.rows[0]?.un).toBe(1);
});
