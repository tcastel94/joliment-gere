// Tests d'intégration de l'enregistrement d'un compte (script pnpm jg:utilisateur) : création, mise à jour qui ferme
// les sessions du compte, refus d'un troisième compte.
import { spawnSync } from "node:child_process";
import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { enregistrerCompte, NB_COMPTES_MAX } from "@/lib/auth/comptes";
import { creerSession } from "@/lib/auth/sessions";
import { db } from "@/lib/db";
import { session, utilisateur } from "@/lib/db/schema";

beforeEach(async () => {
  await db.execute(sql`delete from session`);
  await db.execute(sql`delete from utilisateur`);
});

async function idDe(email: string): Promise<string> {
  const [u] = await db.select({ id: utilisateur.id }).from(utilisateur).where(eq(utilisateur.email, email));
  if (!u) throw new Error(`compte absent : ${email}`);
  return u.id;
}

async function nbSessions(utilisateurId: string): Promise<number> {
  return (await db.select().from(session).where(eq(session.utilisateurId, utilisateurId))).length;
}

test("création d'un compte : aucune session fermée", async () => {
  expect(await enregistrerCompte({ email: "a@exemple.test", nom: "Aline", hashMdp: "h1" })).toEqual({
    cree: true,
    sessionsFermees: 0,
  });
});

test("changement de mot de passe : toutes les sessions du compte sont fermées, pas celles de l'autre", async () => {
  await enregistrerCompte({ email: "a@exemple.test", nom: "Aline", hashMdp: "h1" });
  await enregistrerCompte({ email: "b@exemple.test", nom: "Bruno", hashMdp: "h2" });
  const a = await idDe("a@exemple.test");
  const b = await idDe("b@exemple.test");
  await creerSession(a, "PC");
  await creerSession(a, "Téléphone");
  await creerSession(b, "PC");

  const r = await enregistrerCompte({ email: "a@exemple.test", nom: "Aline", hashMdp: "h3" });

  expect(r).toEqual({ cree: false, sessionsFermees: 2 });
  expect(await nbSessions(a)).toBe(0);
  expect(await nbSessions(b)).toBe(1);
  const [u] = await db.select({ hash: utilisateur.hashMdp }).from(utilisateur).where(eq(utilisateur.id, a));
  expect(u?.hash).toBe("h3");
});

test(`troisième compte refusé (exactement ${NB_COMPTES_MAX}), la mise à jour d'un compte existant reste permise`, async () => {
  await enregistrerCompte({ email: "a@exemple.test", nom: "Aline", hashMdp: "h1" });
  await enregistrerCompte({ email: "b@exemple.test", nom: "Bruno", hashMdp: "h2" });

  await expect(enregistrerCompte({ email: "c@exemple.test", nom: "Chloé", hashMdp: "h3" })).rejects.toThrow(
    "Joliment Géré a déjà ses 2 comptes : impossible d'en créer un troisième. Pour changer un mot de passe, indiquez l'e-mail d'un compte existant.",
  );
  expect((await db.select().from(utilisateur)).length).toBe(2);

  expect(await enregistrerCompte({ email: "b@exemple.test", nom: "Bruno B.", hashMdp: "h4" })).toMatchObject({ cree: false });
});

/** Lance le vrai script (tsx) sur la base de test, mot de passe saisi deux fois sur l'entrée standard. */
function lancerScript(email: string, nom: string) {
  const mdp = "un-mot-de-passe-assez-long";
  return spawnSync("pnpm", ["exec", "tsx", "scripts/creer-utilisateur.ts", "--email", email, "--nom", nom], {
    input: `${mdp}\n${mdp}\n`,
    encoding: "utf8",
    // DATABASE_URL vise déjà la base de test (tests/integration/setup.ts) ; dotenv ne l'écrase pas.
    env: process.env,
  });
}

test("script : mise à jour → « N session(s) fermée(s) », troisième compte → code 1 et message clair", async () => {
  await enregistrerCompte({ email: "a@exemple.test", nom: "Aline", hashMdp: "h1" });
  await enregistrerCompte({ email: "b@exemple.test", nom: "Bruno", hashMdp: "h2" });
  await creerSession(await idDe("a@exemple.test"), "PC");

  const maj = lancerScript("a@exemple.test", "Aline");
  expect(maj.status).toBe(0);
  expect(maj.stdout).toContain("Compte a@exemple.test mis à jour. 1 session(s) fermée(s).");

  const refus = lancerScript("c@exemple.test", "Chloé");
  expect(refus.status).toBe(1);
  expect(refus.stderr).toContain("Erreur : Joliment Géré a déjà ses 2 comptes : impossible d'en créer un troisième.");
}, 60_000);
