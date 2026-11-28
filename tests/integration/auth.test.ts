// Tests d'intégration de l'authentification : connexion, verrouillage, sessions glissantes, révocation, audit.
import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { hacherMotDePasse } from "@/lib/auth/motdepasse";
import { creerSession, revoquerSession, revoquerToutesSessions, validerSession } from "@/lib/auth/sessions";
import { tenterConnexion } from "@/lib/auth/verrouillage";
import { db, fermerDb } from "@/lib/db";
import { journalAudit, session, utilisateur } from "@/lib/db/schema";

const MDP = "un-mot-de-passe-long";
const JOUR = 24 * 60 * 60 * 1000;

async function creerUtilisateurTest(email: string, mdp: string): Promise<string> {
  const [u] = await db
    .insert(utilisateur)
    .values({ email, nomAffiche: email.split("@")[0] ?? email, hashMdp: await hacherMotDePasse(mdp) })
    .returning({ id: utilisateur.id });
  if (!u) throw new Error("utilisateur non créé");
  return u.id;
}

async function actionsAudit(): Promise<string[]> {
  return (await db.select({ a: journalAudit.action }).from(journalAudit).orderBy(journalAudit.id)).map((l) => l.a);
}

beforeEach(async () => {
  // Le journal est inaltérable (même truncate) : on ne nettoie que les tables vidables.
  await db.execute(sql`delete from session`);
  await db.execute(sql`delete from utilisateur`);
});

test("connexion réussie puis session valide (email insensible à la casse)", async () => {
  await creerUtilisateurTest("b@exemple.test", MDP);
  const r = await tenterConnexion("B@Exemple.test", MDP, "Pixel");
  expect(r.ok).toBe(true);
  if (r.ok) {
    const v = await validerSession(r.jeton);
    expect(v).not.toBeNull();
    expect(v?.utilisateur.email).toBe("b@exemple.test");
    expect(v?.session.appareil).toBe("Pixel");
    expect(v?.utilisateur).not.toHaveProperty("hashMdp");
  }
});

test("5 échecs verrouillent 15 min, même avec le bon mot de passe ensuite", async () => {
  await creerUtilisateurTest("b@exemple.test", MDP);
  for (let i = 0; i < 4; i++) {
    expect(await tenterConnexion("b@exemple.test", "faux", "PC")).toEqual({ ok: false, raison: "identifiants" });
  }
  const cinquieme = await tenterConnexion("b@exemple.test", "faux", "PC");
  expect(cinquieme).toMatchObject({ ok: false, raison: "verrouille" });
  const r = await tenterConnexion("b@exemple.test", MDP, "PC");
  expect(r).toMatchObject({ ok: false, raison: "verrouille" });
  if (!r.ok) {
    const delta = (r.reessayerApres?.getTime() ?? 0) - Date.now();
    expect(delta).toBeGreaterThan(14 * 60 * 1000);
    expect(delta).toBeLessThanOrEqual(15 * 60 * 1000);
  }
  expect(await actionsAudit()).toContain("connexion.verrouillee");
});

test("le verrou expiré laisse passer le bon mot de passe et remet le compteur à zéro", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  for (let i = 0; i < 5; i++) await tenterConnexion("b@exemple.test", "faux", "PC");
  await db.update(utilisateur).set({ verrouilleJusqua: new Date(Date.now() - 1000), echecsConsecutifs: 3 }).where(eq(utilisateur.id, id));
  expect((await tenterConnexion("b@exemple.test", MDP, "PC")).ok).toBe(true);
  const [u] = await db.select().from(utilisateur).where(eq(utilisateur.id, id));
  expect(u?.echecsConsecutifs).toBe(0);
  expect(u?.verrouilleJusqua).toBeNull();
});

test("échecs parallèles : le compteur est atomique", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  await Promise.all(Array.from({ length: 4 }, () => tenterConnexion("b@exemple.test", "faux", "PC")));
  const [u] = await db.select().from(utilisateur).where(eq(utilisateur.id, id));
  expect(u?.echecsConsecutifs).toBe(4);
});

test("compte inconnu : même réponse que mauvais mot de passe", async () =>
  expect(await tenterConnexion("inconnu@exemple.test", "x", "PC")).toEqual({ ok: false, raison: "identifiants" }));

test("l'audit trace réussite et échec sans jamais le mot de passe", async () => {
  await creerUtilisateurTest("b@exemple.test", MDP);
  await tenterConnexion("b@exemple.test", "faux-mot-de-passe", "PC");
  await tenterConnexion("b@exemple.test", MDP, "PC");
  const lignes = await db.select().from(journalAudit).orderBy(journalAudit.id);
  expect(lignes.map((l) => l.action).slice(-2)).toEqual(["connexion.echec", "connexion.reussie"]);
  const texte = JSON.stringify(lignes);
  expect(texte).not.toContain("faux-mot-de-passe");
  expect(texte).not.toContain(MDP);
});

test("le jeton n'est jamais stocké en clair", async () => {
  await creerUtilisateurTest("b@exemple.test", MDP);
  const r = await tenterConnexion("b@exemple.test", MDP, "PC");
  if (!r.ok) throw new Error("connexion refusée");
  const [s] = await db.select({ id: session.id }).from(session);
  expect(s?.id).not.toBe(r.jeton);
  expect(s?.id).toMatch(/^[0-9a-f]{64}$/);
  expect(r.jeton).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

test("se déconnecter partout coupe tous les appareils", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  const pixel = await creerSession(id, "Pixel");
  const pc = await creerSession(id, "PC");
  await revoquerToutesSessions(id);
  expect(await validerSession(pixel.jeton)).toBeNull();
  expect(await validerSession(pc.jeton)).toBeNull();
  expect(await actionsAudit()).toContain("deconnexion.partout");
});

test("se déconnecter ne coupe que cet appareil", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  const pixel = await creerSession(id, "Pixel");
  const pc = await creerSession(id, "PC");
  await revoquerSession(pixel.jeton);
  expect(await validerSession(pixel.jeton)).toBeNull();
  expect(await validerSession(pc.jeton)).not.toBeNull();
  expect(await actionsAudit()).toContain("deconnexion");
});

test("session expirée refusée", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  const s = await creerSession(id, "PC");
  await db.update(session).set({ expireAt: sql`now() - interval '1 minute'` });
  expect(await validerSession(s.jeton)).toBeNull();
  expect(await db.select().from(session)).toHaveLength(0);
});

test("session de 30 jours, prolongée quand il reste moins de 15 jours", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  const s = await creerSession(id, "PC");
  expect(Math.abs(s.expireAt.getTime() - (Date.now() + 30 * JOUR))).toBeLessThan(60_000);
  // 20 jours restants : pas de prolongation.
  await db.update(session).set({ expireAt: new Date(Date.now() + 20 * JOUR) });
  expect((await validerSession(s.jeton))?.session.expireAt.getTime()).toBeLessThan(Date.now() + 21 * JOUR);
  // 10 jours restants : retour à 30 jours.
  await db.update(session).set({ expireAt: new Date(Date.now() + 10 * JOUR) });
  const v = await validerSession(s.jeton);
  expect(Math.abs((v?.session.expireAt.getTime() ?? 0) - (Date.now() + 30 * JOUR))).toBeLessThan(60_000);
  const [ligne] = await db.select().from(session);
  expect(Math.abs((ligne?.expireAt.getTime() ?? 0) - (Date.now() + 30 * JOUR))).toBeLessThan(60_000);
});

test("la dernière activité est mise à jour", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  const s = await creerSession(id, "PC");
  const ancienne = new Date(Date.now() - 2 * JOUR);
  await db.update(session).set({ derniereActiviteAt: ancienne });
  await validerSession(s.jeton);
  const [ligne] = await db.select().from(session);
  expect(ligne?.derniereActiviteAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
});

test("la session survit à un redémarrage (nouveau pool de connexions)", async () => {
  const id = await creerUtilisateurTest("b@exemple.test", MDP);
  const s = await creerSession(id, "PC");
  await fermerDb();
  expect(await validerSession(s.jeton)).not.toBeNull();
});

test("jeton inconnu ou vide refusé", async () => {
  expect(await validerSession("")).toBeNull();
  expect(await validerSession("n-importe-quoi")).toBeNull();
});
