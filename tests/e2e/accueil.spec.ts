// Tests e2e de l'accueil (tableau de bord de la direction A), sur PC et sur téléphone : salutation, bandeau question et
// suggestions, cartes, listes, mouvement réduit (aucune animation, compteur à sa valeur finale) et absence de défilement
// horizontal sur téléphone. Lecture seule : les comptes partagés « a » (pc) et « b » (telephone) ne sont pas modifiés.
import { expect, test, type Page } from "@playwright/test";
import { COMPTES_TEST, seConnecter } from "./comptes";

const SUGGESTIONS = [
  "Quand se termine l'assurance habitation ?",
  "Quel est notre fournisseur d'électricité ?",
  "Quels documents avons-nous pour la maison ?",
];
const CONNEXIONS = ["Gmail", "Google Drive", "Archive des documents", "Assistant local", "Claude (secours)"];

/** Compte de lecture du projet : « a » sur PC, « b » sur téléphone. */
const compte = (projet: string) => (projet === "pc" ? "a" : "b");

async function ouvrirAccueil(page: Page, projet: string): Promise<void> {
  await seConnecter(page, compte(projet));
  await expect(page).toHaveURL(/\/$/);
}

test("salutation, date du jour et phrase d'état", async ({ page }, info) => {
  await ouvrirAccueil(page, info.project.name);
  await expect(page.getByRole("heading", { level: 1, name: `Bonjour ${COMPTES_TEST[compte(info.project.name)].nom}` })).toBeVisible();
  // Date en toutes lettres, avec une majuscule (« Dimanche 29 novembre »).
  await expect(page.getByTestId("date-du-jour")).toHaveText(/^(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \d{1,2} \p{L}+$/u);
  await expect(page.getByTestId("phrase-etat")).not.toBeEmpty();
  await expect(page.getByRole("button", { name: /Passer en thème (clair|sombre)/ })).toBeVisible();
});

test("bandeau : la question saisie ouvre l'écran Questions, champ prérempli", async ({ page }, info) => {
  await ouvrirAccueil(page, info.project.name);
  await page.getByLabel("Que voulez-vous savoir ?").fill("chaudière");
  await page.getByRole("button", { name: "Demander" }).click();
  await expect(page).toHaveURL(/\/questions\?q=chaudi%C3%A8re$/);
  await expect(page.getByLabel("Votre question")).toHaveValue("chaudière");
});

test("bandeau : une suggestion ouvre l'écran Questions avec son texte", async ({ page }, info) => {
  await ouvrirAccueil(page, info.project.name);
  for (const s of SUGGESTIONS) await expect(page.getByRole("link", { name: s })).toBeVisible();
  await page.getByRole("link", { name: SUGGESTIONS[1]! }).click();
  await expect(page).toHaveURL(/\/questions\?q=/);
  await expect(page.getByLabel("Votre question")).toHaveValue(SUGGESTIONS[1]!);
});

test("cartes, listes et liens du tableau de bord", async ({ page }, info) => {
  await ouvrirAccueil(page, info.project.name);
  for (const titre of ["Arrivés récemment", "Vos dernières questions", "Bientôt ici"]) {
    await expect(page.getByRole("heading", { name: titre })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "À vérifier", exact: true })).toBeVisible();
  // Les 5 connexions, dans l'ordre fixe, chacune avec son état écrit en toutes lettres.
  const connexions = page.getByTestId("connexions").getByRole("listitem");
  await expect(connexions).toHaveCount(5);
  for (const [i, nom] of CONNEXIONS.entries()) {
    await expect(connexions.nth(i)).toBeVisible();
    await expect(connexions.nth(i)).toContainText(nom);
  }
  // « Trier maintenant » mène à l'onglet « À vérifier » de l'écran Documents.
  const trier = page.getByRole("link", { name: /Trier maintenant/ });
  await expect(trier).toBeVisible();
  await expect(trier).toHaveAttribute("href", "/documents?onglet=a-verifier");
  // Arrivés récemment : la base de test contient des mails gardés ; chaque ligne ouvre un mail ou un document.
  const recents = page.getByTestId("recents").getByRole("link");
  await expect(recents.first()).toBeVisible();
  const liens = await recents.evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  expect(liens.length).toBeGreaterThan(0);
  expect(liens.length).toBeLessThanOrEqual(5);
  for (const href of liens) expect(href).toMatch(/^\/(mails|documents)\/[0-9a-f-]{36}$/);
  // Le titre tient sur une ligne (coupé par des points de suspension s'il est trop long).
  const titre = page.getByTestId("recents").getByTestId("titre-recent").first();
  await expect(titre).toHaveCSS("white-space", "nowrap");
  await expect(titre).toHaveCSS("text-overflow", "ellipsis");
  // Bientôt ici : trois étiquettes fixes.
  for (const e of ["Factures à récupérer", "Échéances du mois", "Alertes de prélèvement"]) {
    await expect(page.getByText(e, { exact: true })).toBeVisible();
  }
  await page.getByRole("link", { name: /Trier maintenant/ }).click();
  await expect(page).toHaveURL(/\/documents\?onglet=a-verifier$/);
});

test("téléphone : aucun défilement horizontal", async ({ page }, info) => {
  test.skip(info.project.name !== "telephone");
  await ouvrirAccueil(page, info.project.name);
  await expect(page.getByRole("heading", { name: "Bientôt ici" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test.describe("mouvement réduit", () => {
  test.use({ reducedMotion: "reduce" });

  test("aucune animation, le compteur « À vérifier » affiche directement sa valeur", async ({ page }, info) => {
    await ouvrirAccueil(page, info.project.name);
    // Le compteur existe en version compacte (téléphone) et complète (PC) : on lit celui qui est affiché.
    const compteur = page.locator('[data-testid="compteur-a-verifier"]:visible');
    await expect(compteur).toHaveCount(1);
    // Hydratation terminée : plus aucun compteur en attente (sinon on lirait la valeur finale du HTML serveur).
    await expect(page.locator(".jg-compteur-attente")).toHaveCount(0);
    // Valeur finale (celle des lecteurs d'écran) : au moins 2 grâce aux mails « à vérifier » permanents de
    // preparation-globale.ts, pour qu'un défilement depuis 0 se voie forcément.
    const finale = ((await compteur.locator(".sr-only").textContent()) ?? "").trim();
    expect(finale).toMatch(/^\d[\d\s\u202f]*$/);
    expect(Number(finale.replace(/\D/g, ""))).toBeGreaterThan(1);
    // Lecture unique, sans réessai : un compteur animé afficherait encore une valeur intermédiaire à cet instant.
    const affichee = ((await compteur.locator("[aria-hidden=true]").textContent()) ?? "").trim();
    expect(affichee).toBe(finale);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});
