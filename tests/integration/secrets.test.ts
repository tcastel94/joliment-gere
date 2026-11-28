// Tests d'intégration du stockage des secrets : jamais en clair, upsert idempotent.
import { expect, test } from "vitest";
import { db } from "@/lib/db";
import { secret } from "@/lib/db/schema";
import { enregistrerSecret, lireSecret } from "@/lib/secrets";

test("la valeur stockée n'est jamais en clair", async () => {
  await enregistrerSecret("imap.boite-foyer", "abcd efgh");
  const [l] = await db.select().from(secret);
  expect(l!.valeurChiffree).not.toContain("abcd");
  expect(await lireSecret("imap.boite-foyer")).toBe("abcd efgh");
});

test("enregistrer deux fois met à jour (upsert) et rafraîchit maj_at", async () => {
  await enregistrerSecret("api.test", "v1");
  const [avant] = (await db.select().from(secret)).filter((s) => s.nom === "api.test");
  await new Promise((r) => setTimeout(r, 20));
  await enregistrerSecret("api.test", "v2");
  const lignes = (await db.select().from(secret)).filter((s) => s.nom === "api.test");
  expect(lignes).toHaveLength(1);
  expect(await lireSecret("api.test")).toBe("v2");
  expect(lignes[0]!.majAt.getTime()).toBeGreaterThan(avant!.majAt.getTime());
});

test("un secret inconnu donne null", async () => {
  expect(await lireSecret("n-existe-pas")).toBeNull();
});
