// Tests e2e de l'écran « Questions » : réponse sourcée, demande d'accord pour Claude, refus, rien trouvé, réglage du
// secours automatique, et aucun défilement horizontal sur téléphone (réponse avec un très long mot, page d'un mail et
// page d'un document). Le serveur e2e tourne avec JG_CONNECTEURS_FACTICES=1 (faux Ollama et faux Claude) ; les mails
// et fragments sont fabriqués par tests/e2e/preparation-globale.ts.
import { expect, test } from "@playwright/test";
import { compteDuProjet, ID_DOCUMENT_CONSULTATION, ID_MAIL_CONSULTATION, seConnecter } from "./comptes";

async function poser(page: import("@playwright/test").Page, texte: string) {
  await page.getByLabel("Votre question").fill(texte);
  await page.getByRole("button", { name: "Demander" }).click();
}

test("question connue : réponse avec une source cliquable", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.goto("/questions");
  await poser(page, "Quel est le contrat de chaudière de la maison ?");
  // Le marqueur [1] du texte est rendu en pastille cliquable qui mène à la carte de la source.
  await expect(page.getByText("D'après l'extrait")).toBeVisible();
  const marqueur = page.getByRole("link", { name: "Source 1", exact: true });
  await expect(marqueur).toHaveAttribute("href", "#source-1");
  await expect(page.locator("#source-1")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();
  const lien = page.getByRole("link", { name: /Entretien chaudière/ });
  await expect(lien).toBeVisible();
  await expect(lien).toHaveAttribute("href", /^\/mails\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Réponse rédigée par Claude")).toHaveCount(0);
  await lien.click();
  await expect(page).toHaveURL(/\/mails\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Entretien chaudière" })).toBeVisible();
  await expect(page.getByTestId("texte-mail")).toContainText("contrat d'entretien de la chaudière");
});

test("l'historique du foyer liste la question posée", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.goto("/questions");
  await poser(page, "Quel est le contrat de chaudière de la maison ?");
  await expect(page.getByText("D'après l'extrait")).toBeVisible();
  await page.reload();
  const historique = page.getByRole("region", { name: "Vos questions précédentes" });
  await expect(historique.getByText("Quel est le contrat de chaudière de la maison ?").first()).toBeVisible();
});

test("un clic dans l'historique remet la question dans le champ", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.goto("/questions");
  await poser(page, "Quel est le contrat de chaudière de la maison ?");
  await expect(page.getByText("D'après l'extrait")).toBeVisible();
  // L'historique se met à jour sans rechargement ; on retape autre chose puis on clique l'entrée.
  const historique = page.getByRole("region", { name: "Vos questions précédentes" });
  const entree = historique.getByRole("link", { name: /Quel est le contrat de chaudière/ }).first();
  await expect(entree).toBeVisible();
  await page.getByLabel("Votre question").fill("autre chose");
  await entree.click();
  await expect(page.getByLabel("Votre question")).toHaveValue("Quel est le contrat de chaudière de la maison ?");
  await expect(page.getByText("D'après l'extrait")).toHaveCount(0);
});

test("réponse locale impossible : accord demandé, puis refus", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.goto("/questions");
  await poser(page, "[incertain] Quel est le contrat de chaudière de la maison ?");
  await expect(
    page.getByText("La réponse locale n'est pas possible. Demander à Claude ? Les extraits concernés seront envoyés à Anthropic."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Oui" })).toBeVisible();
  await page.getByRole("button", { name: "Non" }).click();
  await expect(page.getByText("Je n'ai pas pu répondre.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Oui" })).toHaveCount(0);
});

test("réponse locale impossible : accord donné, réponse de Claude", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.goto("/questions");
  await poser(page, "[incertain] Quel est le contrat de chaudière de la maison ?");
  await page.getByRole("button", { name: "Oui" }).click();
  await expect(page.getByText("Réponse rédigée par Claude (Anthropic).")).toBeVisible();
  await expect(page.getByRole("link", { name: /Entretien chaudière/ })).toBeVisible();
});

test("question sans rapport : rien trouvé, sans bouton", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.goto("/questions");
  await poser(page, "xylophone zébu quartz");
  await expect(page.getByText("Je n'ai rien trouvé dans vos documents.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Oui" })).toHaveCount(0);
});

test("l'accueil ouvre l'écran des questions avec la question préremplie", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.getByLabel("Que voulez-vous savoir ?").fill("chaudière");
  await page.getByRole("button", { name: "Demander" }).click();
  await expect(page).toHaveURL(/\/questions\?q=chaudi/);
  await expect(page.getByLabel("Votre question")).toHaveValue("chaudière");
});

test("réglage du secours Claude : décoché par défaut et mémorisé", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("secours", info.project.name));
  await page.goto("/reglages");
  const case_ = page.getByLabel("Autoriser Claude automatiquement quand la réponse locale n'est pas possible");
  await expect(case_).not.toBeChecked();
  await expect(page.getByText("Les extraits concernés seront alors envoyés à Anthropic sans vous le demander.")).toBeVisible();
  await case_.check();
  await expect(page.getByText("Réglage enregistré")).toBeVisible();
  await page.reload();
  await expect(case_).toBeChecked();
});

test("téléphone : une réponse avec un très long mot, la page d'un mail et celle d'un document ne débordent pas", async ({ page }, info) => {
  test.skip(info.project.name !== "telephone");
  await seConnecter(page, compteDuProjet("questions", info.project.name));
  await page.goto("/questions");
  // « [long] » : le faux Ollama répond avec une référence de 93 lettres sans espace (voir src/lib/ia/factices.ts).
  await poser(page, "[long] Quel est le contrat de chaudière de la maison ?");
  const reponse = page.getByText(/D'après l'extrait/);
  await expect(reponse).toContainText("CONTRATENTRETIENCHAUDIEREMAISON");
  const pageDeborde = () => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(await reponse.evaluate((e) => e.scrollWidth <= e.clientWidth), "texte de la réponse").toBe(true);
  expect(await pageDeborde(), "page Questions").toBe(false);
  for (const [chemin, titre] of [
    [`/mails/${ID_MAIL_CONSULTATION}`, "Votre facture"],
    [`/documents/${ID_DOCUMENT_CONSULTATION}`, "Facture de test.pdf"],
  ] as const) {
    await page.goto(chemin);
    await expect(page.getByRole("heading", { level: 1, name: titre })).toBeVisible();
    expect(await pageDeborde(), chemin).toBe(false);
  }
});
