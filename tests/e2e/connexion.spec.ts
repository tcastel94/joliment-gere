// Tests e2e de l'authentification : connexion, redirections sans session, cookie, déconnexion, verrou, redémarrage serveur.
import { spawn, type ChildProcess } from "node:child_process";
import { expect, test } from "@playwright/test";
import { compteDuProjet, COMPTES_TEST, seConnecter } from "./comptes";

test("connexion OK → accueil", async ({ page }) => {
  await seConnecter(page, "a");
  await expect(page).toHaveURL(/\/$/);
});

test("accès à / sans cookie → /connexion", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/connexion$/);
  await expect(page.getByRole("button", { name: "Se connecter" })).toBeVisible();
});

test("cookie invalide → /connexion et cookie effacé", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "jg_session", value: "jeton-invalide", url: baseURL ?? "" }]);
  await page.goto("/");
  await expect(page).toHaveURL(/\/connexion$/);
  expect((await context.cookies()).find((c) => c.name === "jg_session")).toBeUndefined();
});

test("cookie de session httpOnly, Secure, SameSite Lax (y compris sur http://127.0.0.1)", async ({ page, context }) => {
  await seConnecter(page, "b");
  const c = (await context.cookies()).find((x) => x.name === "jg_session");
  expect(c).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  // Environ 30 jours.
  expect((c?.expires ?? 0) - Date.now() / 1000).toBeGreaterThan(29 * 24 * 3600);
});

test("identifiants incorrects : message unique", async ({ page }) => {
  await page.goto("/connexion");
  await page.getByLabel("E-mail").fill("inconnu@exemple.test");
  await page.getByLabel("Mot de passe").fill("mauvais-mot-de-passe");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText("Identifiants incorrects");
});

test("page de connexion : visuel et accroche, alerte visible sur mauvais mot de passe", async ({ page }) => {
  await page.goto("/connexion");
  await expect(page.getByText("Tout est joliment géré chez nous")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bonjour" })).toBeVisible();
  await page.getByLabel("E-mail").fill("inconnu@exemple.test");
  await page.getByLabel("Mot de passe").fill("mauvais-mot-de-passe");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("5 échecs → « Trop de tentatives »", async ({ page }, info) => {
  // Compte propre au projet : les échecs de l'autre projet, en parallèle, ne le verrouillent jamais en avance.
  const compte = compteDuProjet("verrou", info.project.name);
  await page.goto("/connexion");
  for (let i = 1; i <= 5; i++) {
    await page.getByLabel("E-mail").fill(compte.email);
    await page.getByLabel("Mot de passe").fill(`mauvais-${i}`);
    // On attend la réponse de l'action serveur : le message affiché est bien celui de CETTE tentative.
    const reponse = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/connexion");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await reponse;
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      i < 5 ? "Identifiants incorrects" : "Trop de tentatives. Réessayez dans 15 minutes.",
    );
    await expect(page.getByRole("button", { name: "Se connecter" })).toBeEnabled();
  }
});

test("se déconnecter → /connexion, cookie effacé, l'accueil redevient inaccessible", async ({ page, context }) => {
  await seConnecter(page, "a");
  await page.goto("/reglages");
  await page.getByRole("button", { name: "Se déconnecter", exact: true }).click();
  await expect(page).toHaveURL(/\/connexion$/);
  expect((await context.cookies()).find((c) => c.name === "jg_session")).toBeUndefined();
  await page.goto("/");
  await expect(page).toHaveURL(/\/connexion$/);
});

test("déjà connecté : /connexion renvoie à l'accueil", async ({ page }) => {
  await seConnecter(page, "b");
  await page.goto("/connexion");
  await expect(page.getByRole("heading", { name: `Bonjour ${COMPTES_TEST.b.nom}` })).toBeVisible();
});

// Serveur dédié (port propre à chaque projet) sur le build déjà produit par le webServer de Playwright.
function demarrerServeur(port: number): ChildProcess {
  return spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL_TEST ?? "" },
    stdio: "ignore",
  });
}

async function attendrePret(url: string): Promise<void> {
  const limite = Date.now() + 30_000;
  while (Date.now() < limite) {
    try {
      if ((await fetch(url, { redirect: "manual" })).status < 500) return;
    } catch {
      // Pas encore à l'écoute.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Serveur injoignable : ${url}`);
}

async function arreter(serveur: ChildProcess): Promise<void> {
  if (serveur.exitCode !== null) return;
  const fin = new Promise((r) => serveur.once("exit", r));
  serveur.kill("SIGTERM");
  await fin;
}

test("serveur arrêté puis relancé entre deux navigations → toujours connecté", async ({ page }, info) => {
  test.setTimeout(90_000);
  const port = info.project.name === "pc" ? 3101 : 3102;
  const base = `http://127.0.0.1:${port}`;
  let serveur = demarrerServeur(port);
  try {
    await attendrePret(`${base}/connexion`);
    await seConnecter(page, "a", base);

    await arreter(serveur);
    serveur = demarrerServeur(port);
    await attendrePret(`${base}/connexion`);

    await page.goto(`${base}/`);
    await expect(page.getByRole("heading", { name: `Bonjour ${COMPTES_TEST.a.nom}` })).toBeVisible();
  } finally {
    await arreter(serveur);
  }
});
