// Test d'intégration de la liste des appareils connectés : sessions non expirées, la plus récente d'abord, repérage de la courante.
import { sql } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { listerSessions } from "@/lib/auth/sessions";
import { db } from "@/lib/db";
import { session, utilisateur } from "@/lib/db/schema";

const MIN = 60_000;

async function creerUtilisateur(email: string): Promise<string> {
  const [u] = await db.insert(utilisateur).values({ email, nomAffiche: "Test", hashMdp: "x" }).returning({ id: utilisateur.id });
  if (!u) throw new Error("utilisateur non créé");
  return u.id;
}

beforeEach(async () => {
  await db.execute(sql`delete from session`);
  await db.execute(sql`delete from utilisateur`);
});

test("deux sessions actives et une expirée : 2 lignes, la plus récente d'abord, la courante repérée", async () => {
  const moi = await creerUtilisateur("a@exemple.test");
  const autre = await creerUtilisateur("b@exemple.test");
  const maintenant = Date.now();
  const futur = new Date(maintenant + 60 * MIN);
  await db.insert(session).values([
    { id: "h-ancienne", utilisateurId: moi, appareil: "Ordinateur", derniereActiviteAt: new Date(maintenant - 120 * MIN), expireAt: futur },
    { id: "h-recente", utilisateurId: moi, appareil: "Téléphone", derniereActiviteAt: new Date(maintenant - 2 * MIN), expireAt: futur },
    { id: "h-expiree", utilisateurId: moi, appareil: "Vieille tablette", derniereActiviteAt: new Date(maintenant - 1 * MIN), expireAt: new Date(maintenant - MIN) },
    { id: "h-autre", utilisateurId: autre, appareil: "Autre", expireAt: futur },
  ]);
  const lignes = await listerSessions(moi, "h-ancienne");
  expect(lignes.map((l) => l.appareil)).toEqual(["Téléphone", "Ordinateur"]);
  expect(lignes.map((l) => l.courante)).toEqual([false, true]);
  // Ni identifiant ni hash dans ce qui sort.
  expect(Object.keys(lignes[0] ?? {}).sort()).toEqual(["appareil", "courante", "derniereActiviteAt"]);
  expect((await listerSessions(moi)).every((l) => !l.courante)).toBe(true);
});
