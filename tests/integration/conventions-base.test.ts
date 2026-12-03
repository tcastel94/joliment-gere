// Tests d'intégration : conventions de la base (timestamptz, pas de flottant) et validation de l'environnement.
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { chargerEnv } from "@/lib/env";
import { db } from "@/lib/db";

test("aucune colonne timestamp sans fuseau", async () => {
  const r = await db.execute(sql`select table_name, column_name from information_schema.columns
    where table_schema='public' and data_type='timestamp without time zone'`);
  expect(r.rows).toEqual([]);
});

test("aucune colonne en flottant ou numeric", async () => {
  const r = await db.execute(sql`select table_name, column_name from information_schema.columns
    where table_schema='public' and data_type in ('real','double precision','numeric')`);
  expect(r.rows).toEqual([]);
});

test("les tables du socle existent", async () => {
  const r = await db.execute(sql`select table_name from information_schema.tables
    where table_schema='public' and table_name in ('utilisateur','session','journal_audit','secret','execution_tache')`);
  expect(r.rows).toHaveLength(5);
});

test("l'e-mail doit être en minuscules et le thème valide", async () => {
  await expect(
    db.execute(sql`insert into utilisateur (email, nom_affiche, hash_mdp) values ('A@exemple.test','A','h')`),
  ).rejects.toThrow();
  await expect(
    db.execute(sql`insert into utilisateur (email, nom_affiche, hash_mdp, theme) values ('b@exemple.test','B','h','rose')`),
  ).rejects.toThrow();
  await db.execute(sql`insert into utilisateur (email, nom_affiche, hash_mdp) values ('c@exemple.test','C','h')`);
});

test("chargerEnv refuse une clé maître absente", () => {
  expect(() => chargerEnv({ DATABASE_URL: "postgres://x" })).toThrow(/JG_CLE_MAITRE/);
});

test("l'extension vector est installée", async () => {
  const r = await db.execute(sql`select extversion from pg_extension where extname = 'vector'`);
  expect(r.rows).toHaveLength(1);
});

test("le référentiel des comptes est en place", async () => {
  const cat = await db.execute(sql`select nature from categorie where nom = 'Transfert interne'`);
  expect(cat.rows).toEqual([{ nature: "transfert_interne" }]);
  const biens = await db.execute(sql`select count(*)::int as n,
    count(*) filter (where type = 'residence_principale')::int as principales,
    count(*) filter (where type = 'residence_principale' and nom = 'BCR')::int as bcr from bien`);
  expect(biens.rows).toEqual([{ n: 10, principales: 1, bcr: 1 }]);
});
