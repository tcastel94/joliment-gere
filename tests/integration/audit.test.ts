// Tests d'intégration du journal d'audit : écriture, inaltérabilité (triggers), refus des clés sensibles.
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { ErreurAudit, journaliser } from "@/lib/audit";
import { db } from "@/lib/db";
import { journalAudit } from "@/lib/db/schema";

// Drizzle enveloppe l'erreur PostgreSQL : le message du trigger se trouve dans `cause`.
async function causeDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error & { cause?: Error }).cause?.message ?? (e as Error).message;
  }
  return "aucune erreur";
}

test("une entrée est écrite", async () => {
  await journaliser({ utilisateurId: null, action: "connexion.echec", details: { email: "a@exemple.test" } });
  expect((await db.select().from(journalAudit)).length).toBe(1);
});

test("modification, suppression et vidage interdits", async () => {
  await journaliser({ utilisateurId: null, action: "deconnexion" });
  await expect(causeDe(db.execute(sql`update journal_audit set action='x'`))).resolves.toMatch(/journal_audit est inaltérable/);
  await expect(causeDe(db.execute(sql`delete from journal_audit`))).resolves.toMatch(/journal_audit est inaltérable/);
  await expect(causeDe(db.execute(sql`truncate journal_audit`))).resolves.toMatch(/journal_audit est inaltérable/);
});

test("aucun mot de passe dans les détails, même imbriqué, sans fuite de la valeur", async () => {
  await expect(journaliser({ utilisateurId: null, action: "deconnexion", details: { motDePasse: "x" } })).rejects.toBeInstanceOf(ErreurAudit);
  const e = await journaliser({
    utilisateurId: null,
    action: "deconnexion",
    details: { a: [{ b: { MonToken: "valeur-secrete" } }] },
  }).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurAudit);
  expect((e as Error).message).toContain("MonToken");
  expect((e as Error).message).not.toContain("valeur-secrete");
});
