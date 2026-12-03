// Tests e2e de l'interface : navigation PC/téléphone (dont l'entrée active sur la page d'un mail), thème propre à chaque
// utilisateur, bouton de thème des en-têtes (l'accueil : accueil.spec.ts).
import { expect, test } from "@playwright/test";
import { compteDuProjet, ID_MAIL_CONSULTATION, seConnecter } from "./comptes";

test("téléphone : navigation en bas", async ({ page }, info) => {
  test.skip(info.project.name !== "telephone");
  await seConnecter(page, "b");
  await expect(page.getByTestId("nav-bas")).toBeVisible();
  await expect(page.getByTestId("nav-laterale")).toBeHidden();
  // Cibles tactiles d'au moins 44 px.
  for (const nom of ["Accueil", "Réglages"]) {
    const boite = await page.getByTestId("nav-bas").getByRole("link", { name: nom }).boundingBox();
    expect(boite?.height).toBeGreaterThanOrEqual(44);
    expect(boite?.width).toBeGreaterThanOrEqual(44);
  }
});

test("PC : barre latérale", async ({ page }, info) => {
  test.skip(info.project.name !== "pc");
  await seConnecter(page, "a");
  await expect(page.getByTestId("nav-laterale")).toBeVisible();
  await expect(page.getByTestId("nav-bas")).toBeHidden();
});

test("PC : la barre latérale nomme le compte connecté et marque la page courante", async ({ page }, info) => {
  test.skip(info.project.name !== "pc");
  await seConnecter(page, "a");
  const nav = page.getByTestId("nav-laterale");
  await expect(nav).toContainText("Connecté en tant que");
  await expect(nav).toContainText("Aline");
  await expect(nav.getByRole("link", { name: "Accueil" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Réglages" })).not.toHaveAttribute("aria-current", "page");
  await page.goto("/reglages");
  const reglages = nav.getByRole("link", { name: "Réglages" });
  await expect(reglages).toHaveAttribute("aria-current", "page");
  // La couleur de l'entrée active est bien celle du jeton --lien (clair : #1a63c4), pas la couleur héritée.
  await expect(reglages).toHaveCSS("color", "rgb(26, 99, 196)");
  // Route imbriquée avec paramètre : la bonne entrée reste active.
  await page.goto("/questions?q=test");
  await expect(nav.getByRole("link", { name: "Questions" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Accueil" })).not.toHaveAttribute("aria-current", "page");
});

test("téléphone : 4 libellés en bas, sans défilement horizontal", async ({ page }, info) => {
  test.skip(info.project.name !== "telephone");
  await seConnecter(page, "b");
  const nav = page.getByTestId("nav-bas");
  for (const nom of ["Accueil", "Questions", "Documents", "Réglages"]) {
    await expect(nav.getByRole("link", { name: nom })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("le thème est propre à chaque utilisateur et persiste", async ({ page }, info) => {
  // Compte propre au projet : pc et telephone tournent en parallèle et ne partagent jamais ce thème.
  await seConnecter(page, compteDuProjet("theme", info.project.name));
  await page.goto("/reglages");
  // État de départ attendu : sans cela, « Sombre » déjà coché ne déclencherait aucun enregistrement.
  await expect(page.getByLabel("Comme l'appareil")).toBeChecked();
  await page.getByLabel("Sombre").check();
  await expect(page.getByText("Thème enregistré")).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByLabel("Sombre")).toBeChecked();
  // Autre utilisateur après une vraie déconnexion : son thème est « systeme » (appareil clair).
  await page.getByRole("button", { name: "Se déconnecter", exact: true }).click();
  await expect(page).toHaveURL(/\/connexion$/);
  await seConnecter(page, "b");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("« Comme l'appareil » suit le mode sombre de l'appareil, sans classe dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await seConnecter(page, "b");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "systeme");
  await expect(html).not.toHaveClass(/dark/);
  const fond = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(fond).toBe("rgb(14, 20, 29)");
});

test("réglages : déconnexion proposée sous deux formes", async ({ page }) => {
  await seConnecter(page, "b");
  await page.goto("/reglages");
  await expect(page.getByRole("button", { name: "Se déconnecter", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Se déconnecter de tous les appareils" })).toBeVisible();
});

test("réglages : thèmes en groupe radio, appareils avec « cet appareil », budget et interrupteur", async ({ page }) => {
  await seConnecter(page, "b");
  await page.goto("/reglages");
  const groupe = page.getByRole("radiogroup", { name: "Thème" });
  await expect(groupe.getByRole("radio")).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "Mes appareils" })).toBeVisible();
  await expect(page.getByText("cet appareil")).toHaveCount(1);
  await expect(page.getByRole("switch")).toBeVisible();
  await expect(page.getByText("Budget Claude du mois")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("la page d'un mail garde l'entrée « Documents » active", async ({ page }, info) => {
  await seConnecter(page, info.project.name === "pc" ? "a" : "b");
  await page.goto(`/mails/${ID_MAIL_CONSULTATION}`);
  const nav = page.getByTestId(info.project.name === "pc" ? "nav-laterale" : "nav-bas");
  await expect(nav.getByRole("link", { name: "Documents" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Accueil" })).not.toHaveAttribute("aria-current", "page");
});

test("bouton de thème : passe en sombre, et le reste après rechargement", async ({ page }, info) => {
  // Compte propre au projet (pc et telephone tournent en parallèle) ; il part de « Comme l'appareil » (appareil clair).
  await seConnecter(page, compteDuProjet("boutonTheme", info.project.name));
  const html = page.locator("html");
  await expect(html).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Passer en thème sombre" }).click();
  await expect(html).toHaveClass(/dark/);
  await expect(page.getByRole("button", { name: "Passer en thème clair" })).toBeVisible();
  await page.reload();
  await expect(html).toHaveClass(/dark/);
  // Remise du thème d'origine, pour que le test reste rejouable.
  await page.goto("/reglages");
  await page.getByLabel("Comme l'appareil").check();
  await expect(page.getByText("Thème enregistré")).toBeVisible();
  await page.reload();
  await expect(html).not.toHaveClass(/dark/);
});
