// Tests unitaires du hachage des mots de passe (argon2id, 12 caractères minimum).
import { expect, test } from "vitest";
import { ErreurMotDePasse, hacherMotDePasse, LONGUEUR_MIN_MDP, verifierMotDePasse } from "@/lib/auth/motdepasse";

test("hachage argon2id vérifiable, sel aléatoire", async () => {
  const h = await hacherMotDePasse("douze-caract");
  expect(h).toMatch(/^\$argon2id\$/);
  expect(await hacherMotDePasse("douze-caract")).not.toBe(h);
  expect(await verifierMotDePasse(h, "douze-caract")).toBe(true);
  expect(await verifierMotDePasse(h, "douze-caracT")).toBe(false);
});

test("moins de 12 caractères refusés", async () => {
  expect(LONGUEUR_MIN_MDP).toBe(12);
  await expect(hacherMotDePasse("onze-caract")).rejects.toBeInstanceOf(ErreurMotDePasse);
});

test("un hash illisible ne vérifie rien (sans lever)", async () => {
  expect(await verifierMotDePasse("pas-un-hash", "douze-caract")).toBe(false);
});
