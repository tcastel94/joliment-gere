// Tests d'intégration de la santé : base joignable ou non, battement du worker à l'heure ou en retard.
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { GET } from "@/app/api/sante/route";
import { db } from "@/lib/db";
import { executionTache } from "@/lib/db/schema";
import { etatSante } from "@/lib/sante";
import { NOM_BATTEMENT } from "@/worker/taches/battement";

const MINUTE = 60_000;

async function battementReussiIlYa(minutes: number | null): Promise<Date> {
  const maintenant = new Date();
  const reussite = minutes === null ? null : new Date(maintenant.getTime() - minutes * MINUTE);
  await db
    .insert(executionTache)
    .values({ nom: NOM_BATTEMENT, intervalleMinutes: 5, derniereReussiteAt: reussite })
    .onConflictDoUpdate({ target: executionTache.nom, set: { derniereReussiteAt: reussite } });
  return maintenant;
}

beforeEach(async () => {
  await db.delete(executionTache).where(eq(executionTache.nom, NOM_BATTEMENT));
});

test("santé : worker à l'heure", async () => {
  await battementReussiIlYa(2);
  const reponse = await GET();
  expect(reponse.status).toBe(200);
  expect(reponse.headers.get("cache-control")).toBe("no-store");
  expect(await reponse.json()).toEqual({ etat: "ok", base: "ok", worker: "ok" });
});

test("santé : worker en retard", async () => {
  await battementReussiIlYa(11);
  const reponse = await GET();
  expect(reponse.status).toBe(200);
  expect(await reponse.json()).toEqual({ etat: "ok", base: "ok", worker: "en_retard" });
});

test("santé : battement jamais réussi → en retard", async () => {
  expect((await etatSante(new Date())).corps).toEqual({ etat: "ok", base: "ok", worker: "en_retard" });
  await battementReussiIlYa(null);
  expect((await etatSante(new Date())).corps).toEqual({ etat: "ok", base: "ok", worker: "en_retard" });
});

test("santé : seuil de 10 min exactement → encore à l'heure", async () => {
  const maintenant = await battementReussiIlYa(10);
  expect((await etatSante(maintenant)).corps.worker).toBe("ok");
});

test("santé : base en panne → 503", async () => {
  const r = await etatSante(new Date(), async () => {
    throw new Error("connexion refusée");
  });
  expect(r).toEqual({ statut: 503, corps: { etat: "ko", base: "ko", worker: "inconnu" } });
});

test("santé : base qui ne répond pas → 503 après le délai", async () => {
  const debut = Date.now();
  const r = await etatSante(new Date(), () => new Promise<never>(() => {}));
  expect(r.statut).toBe(503);
  expect(Date.now() - debut).toBeLessThan(5_000);
});
