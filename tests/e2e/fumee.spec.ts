// Test de fumée e2e : la page de connexion affiche le nom de l'application et son accroche.
import { expect, test } from "@playwright/test";

test("la page de connexion affiche le nom et l'accroche", async ({ page }) => {
  await page.goto("/connexion");
  await expect(page.getByRole("heading", { name: "Joliment Géré" })).toBeVisible();
  await expect(page.getByText("Tout est joliment géré chez nous")).toBeVisible();
});
