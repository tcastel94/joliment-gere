// Tests e2e de l'écran « Crédits » (Bloc 2a, spec §10 et §11) : depuis l'écran Comptes, créer une fiche (prêt
// fabriqué de 120 000,00 € à 1,2 % sur 240 mois, mensualité 562,67 € hors assurance, assurance 10,00 €, point de
// repère), voir l'écart au repère et l'échéancier, valider, voir la fiche « validée » dans la liste, rattacher les
// prélèvements et retrouver leur découpage sur l'écran Comptes ; une saisie refusée garde les valeurs ; modifier une
// fiche validée la remet « à valider ».
// Les deux projets (pc, telephone) partagent la base : chaque fiche porte un nom propre au projet, et les
// prélèvements fabriqués (preparation-globale.ts) sont propres à chaque projet (`moisRattachement`).
import { expect, test } from "@playwright/test";
import { formaterEuros } from "../../src/lib/montants";
import { compteDuProjet, libelleRattachement, moisRattachement, seConnecter } from "./comptes";

const euros = (centimes: number) => formaterEuros(centimes);

test.beforeEach(async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("comptes", info.project.name));
});

test("créer une fiche, voir l'écart, valider, la voir validée, rattacher les prélèvements", async ({ page }, info) => {
  const projet = info.project.name;
  const nom = `Prêt e2e ${projet}`;
  const debut = moisRattachement(projet);
  await page.goto("/comptes");
  await page.getByRole("link", { name: "Crédits", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Crédits", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Retour aux comptes" })).toHaveAttribute("href", "/comptes");
  await page.getByRole("link", { name: "Ajouter un crédit" }).click();

  await page.getByLabel("Nom du crédit").fill(nom);
  await page.getByLabel("Banque").fill("Banque Exemple");
  await page.getByLabel("Bien").selectOption({ label: "Chessy" });
  await page.getByLabel("Capital emprunté (€)").fill("120 000,00");
  await page.getByLabel("Taux annuel (%)").fill("1,2");
  await page.getByLabel("Durée (en mois)").fill("240");
  await page.getByLabel("Mois de la première échéance").fill(debut);
  await page.getByLabel("Mensualité hors assurance (€)").fill("562,67");
  await page.getByLabel("Assurance par mois (€)").fill("10");
  await page.getByLabel("Capital restant dû (€)").fill("119 500,00");
  await page.getByLabel("À la date du").fill(`${debut}-10`);
  await page.getByRole("button", { name: "Enregistrer" }).click();

  await expect(page).toHaveURL(/\/credits\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: nom, level: 1 })).toBeVisible();
  await expect(page.getByTestId("etat-fiche")).toHaveText("Fiche à valider");
  // Premier mois : intérêts 120,00, capital 442,67, restant dû 119 557,33 ; repère 119 500,00 → écart 57,33.
  const [annee, mois] = debut.split("-");
  await expect(page.getByTestId("ecart-repere")).toHaveText(
    `L'échéancier calculé diffère de ${euros(5733)} du capital restant dû indiqué par la banque au 10/${mois}/${annee}.`,
  );
  const nomsDesMois: Record<string, [string, string]> = { "2024-02": ["février 2024", "mars 2024"], "2024-04": ["avril 2024", "mai 2024"] };
  const [moisDebut, moisSuivant] = nomsDesMois[debut]!;
  await expect(page.getByTestId("ecart-precision")).toHaveText(`Comparaison faite après l'échéance de ${moisDebut}.`);
  const premiere = page.locator(`[data-testid="echeance"][data-mois="${debut}"]`);
  await page.getByTestId("annee-echeancier").locator("summary", { hasText: annee! }).click();
  for (const montant of [44267, 12000, 1000, 11955733]) await expect(premiere).toContainText(euros(montant));
  await expect(page.getByTestId("annee-echeancier")).toHaveCount(21);
  // Les tableaux défilent dans leur cadre : la page ne s'élargit pas (téléphone compris).
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.getByRole("button", { name: "Valider la fiche" }).click();
  await expect(page.getByTestId("etat-fiche")).toHaveText("Fiche validée");
  await expect(page.getByRole("button", { name: "Valider la fiche" })).toHaveCount(0);

  // Rattacher les deux prélèvements fabriqués pour ce projet.
  await expect(page.getByTestId("prelevements-rattaches")).toHaveText("Aucun prélèvement rattaché à ce crédit.");
  const option = page.getByLabel("Prélèvements").locator("option", { hasText: libelleRattachement(projet) });
  // Un groupe = un libellé ET un montant : l'option montre l'exemple, le montant, le nombre et la période.
  await expect(option).toHaveText(`${libelleRattachement(projet)} · ${euros(57267)} · 2 prélèvements · de ${moisDebut} à ${moisSuivant}`);
  await expect(page.getByText("Si le montant du prélèvement change, il faudra le rattacher à nouveau.")).toBeVisible();
  await page.getByLabel("Prélèvements").selectOption((await option.getAttribute("value"))!);
  await page.getByRole("button", { name: "Rattacher" }).click();
  await expect(page.getByTestId("prelevements-rattaches")).toHaveText("2 prélèvements rattachés à ce crédit.");

  await page.getByRole("link", { name: "Retour aux crédits" }).click();
  const fiche = page.getByTestId("credit").filter({ hasText: nom });
  await expect(fiche).toContainText("validée");
  await expect(fiche).toContainText("Banque Exemple · Chessy");

  // Écran Comptes, premier mois du prêt : la mensualité affiche le découpage de la première échéance.
  await page.goto(`/comptes?mois=${debut}`);
  const credits = page.getByTestId("liste-sorties").getByTestId("ligne").filter({ hasText: "Crédits" });
  await expect(credits).toContainText(euros(57267));
  await expect(credits).toContainText(`dont capital ${euros(44267)} · intérêts ${euros(12000)} · assurance ${euros(1000)}`);
});

test("saisie refusée : message et valeurs gardées ; modifier une fiche validée la remet à valider", async ({ page }, info) => {
  const nom = `Prêt modifié ${info.project.name}`;
  await page.goto("/credits/nouveau");
  await page.getByLabel("Nom du crédit").fill(nom);
  await page.getByLabel("Capital emprunté (€)").fill("10 000");
  await page.getByLabel("Taux annuel (%)").fill("1,3555");
  await page.getByLabel("Durée (en mois)").fill("24");
  await page.getByLabel("Mois de la première échéance").fill("2025-01");
  await page.getByLabel("Mensualité hors assurance (€)").fill("5");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  // Le message du formulaire (Next ajoute aussi un « alert » vide, l'annonceur de navigation).
  await expect(page.locator('form [role="alert"]')).toHaveText("Le taux s'écrit avec 3 chiffres après la virgule au plus (ex. 1,35).");
  await expect(page.getByLabel("Nom du crédit")).toHaveValue(nom);
  await page.getByLabel("Taux annuel (%)").fill("0");
  await page.getByLabel("Mensualité hors assurance (€)").fill("500");
  await page.getByRole("button", { name: "Enregistrer" }).click();

  // Prêt à taux zéro : 20 échéances de 500,00.
  await expect(page.getByTestId("etat-fiche")).toHaveText("Fiche à valider");
  await expect(page.getByTestId("ecart-repere")).toHaveCount(0);
  await expect(page.getByTestId("echeance")).toHaveCount(20);
  await page.getByRole("button", { name: "Valider la fiche" }).click();
  await expect(page.getByTestId("etat-fiche")).toHaveText("Fiche validée");

  await page.getByRole("link", { name: "Modifier" }).click();
  await expect(page.getByText("Après modification, la fiche devra être validée à nouveau.")).toBeVisible();
  await expect(page.getByLabel("Mensualité hors assurance (€)")).toHaveValue("500,00");
  await expect(page.getByLabel("Taux annuel (%)")).toHaveValue("0");
  await page.getByLabel("Mensualité hors assurance (€)").fill("1 000");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByTestId("etat-fiche")).toHaveText("Fiche à valider");
  await expect(page.getByTestId("echeance")).toHaveCount(10);
  await page.getByRole("link", { name: "Retour aux crédits" }).click();
  await expect(page.getByTestId("credit").filter({ hasText: nom })).toContainText("à valider");
});
