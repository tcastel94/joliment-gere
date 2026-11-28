// Tests e2e de l'interface : navigation PC/téléphone, thème propre à chaque utilisateur, accueil vide.
import { expect, test } from "@playwright/test";
import { compteDuProjet, seConnecter } from "./comptes";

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
  expect(fond).toBe("rgb(18, 19, 22)");
});

test("accueil vide", async ({ page }) => {
  await seConnecter(page, "a");
  await expect(page.getByText("Rien à faire pour l'instant. Tout est joliment géré.")).toBeVisible();
});

test("réglages : déconnexion proposée sous deux formes", async ({ page }) => {
  await seConnecter(page, "b");
  await page.goto("/reglages");
  await expect(page.getByRole("button", { name: "Se déconnecter", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Se déconnecter de tous les appareils" })).toBeVisible();
});
