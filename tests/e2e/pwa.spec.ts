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

// Derrière `tailscale serve`, une appli arrêtée ne fait pas échouer le réseau : le proxy répond 502. On simule ce
// proxy avec context.route, qui (sous Chromium) intercepte aussi les requêtes émises PAR le service worker, alors que
// page.route ne les voit pas. Le 502 arrive donc bien au fetch() du service worker, qui doit afficher la page de pause.
for (const statut of [502, 503, 504]) {
  test(`proxy qui répond ${statut} pour une navigation → page de pause`, async ({ page, context }) => {
    await seConnecter(page, "a");
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await context.route(
      (url) => url.pathname === "/",
      (route) => route.fulfill({ status: statut, contentType: "text/plain", body: "Mauvaise passerelle" }),
    );
    await page.reload();
    await expect(page.getByText("Joliment Géré fait une pause")).toBeVisible();
    await expect(page.getByText("Mauvaise passerelle")).toBeHidden();
  });
}

test("navigation sans réponse (machine éteinte, délai TCP) → page de pause après ~8 s", async ({ page, context }) => {
  test.setTimeout(60_000);
  await seConnecter(page, "a");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  // Requête jamais servie : seul le délai du service worker peut y mettre fin.
  await context.route((url) => url.pathname === "/", () => new Promise<void>(() => {}));
  const debut = Date.now();
  await page.reload({ waitUntil: "commit" });
  await expect(page.getByText("Joliment Géré fait une pause")).toBeVisible({ timeout: 20_000 });
  expect(Date.now() - debut).toBeGreaterThanOrEqual(7_000);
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
