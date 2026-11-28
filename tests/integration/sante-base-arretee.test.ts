// Test d'intégration : base arrêtée (rien n'écoute sur le port) → /api/sante répond 503 rapidement, sans planter.
import { expect, test } from "vitest";
import { GET } from "@/app/api/sante/route";

// Remplace l'URL de test posée par tests/integration/setup.ts : port 1, sur lequel rien n'écoute.
process.env.DATABASE_URL = "postgres://jg:jg@127.0.0.1:1/jg_test";

test("santé : base arrêtée → 503 en moins de 3 s", async () => {
  const debut = Date.now();
  const reponse = await GET();
  expect(reponse.status).toBe(503);
  expect(await reponse.json()).toEqual({ etat: "ko", base: "ko", worker: "inconnu" });
  expect(Date.now() - debut).toBeLessThan(3_000);
});
