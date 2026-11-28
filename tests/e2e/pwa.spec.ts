// Tests e2e de l'appli installable : manifeste, page de pause hors ligne, et absence de page privée dans les caches.
import { expect, test } from "@playwright/test";
import { seConnecter } from "./comptes";

test("manifest valide", async ({ request }) => {
  const m = await (await request.get("/manifest.webmanifest")).json();
  expect(m).toMatchObject({ name: "Joliment Géré", short_name: "Joliment", display: "standalone", theme_color: "#4A9EFF", lang: "fr", start_url: "/" });
  expect(m.icons).toEqual(expect.arrayContaining([expect.objectContaining({ purpose: "maskable", sizes: "512x512" })]));
});

test("serveur injoignable → page de pause", async ({ page, context }) => {
  await seConnecter(page, "a");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Joliment Géré fait une pause")).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
});

test("aucune page authentifiée en cache", async ({ page }) => {
  await seConnecter(page, "a");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const chemins = await page.evaluate(async () =>
    (await Promise.all((await caches.keys()).map(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)))).flat(),
  );
  expect(chemins).toContain("/hors-ligne.html");
  expect(chemins.every((p) => p === "/hors-ligne.html" || p.startsWith("/icones/"))).toBe(true);
});
