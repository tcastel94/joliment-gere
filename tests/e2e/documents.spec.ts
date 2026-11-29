// Tests e2e des documents : dépôt d'un PDF (message exact) et refus d'un faux PDF, route fichier (401 sans cookie,
// 404, PDF servi), page d'un mail (texte brut, aucune balise injectée, pièce jointe liée, état réel de chaque pièce,
// « Écarter ce mail » en un geste), fichiers en échec listés dans « À regarder » et clic sur une source ; onglets
// (onglet actif annoncé, ouverture directe par ?onglet=, aucun défilement horizontal sur téléphone), quatre compteurs,
// carte « Classement » d'un mail, étiquettes et « Poser une question dessus » d'un document ; totaux « zéro perte »
// (mails en erreur, pièces jointes non prises en charge) et Drive non branché.
import path from "node:path";
import { expect, test } from "@playwright/test";
import { compteDuProjet, ID_DOCUMENT_CONSULTATION, ID_MAIL_CONSULTATION, idMailAEcarter, seConnecter } from "./comptes";

const fichier = (nom: string) => path.resolve(__dirname, "fichiers", nom);

test("ajout d'un PDF : message de confirmation", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents");
  await page.getByLabel("Ajouter un document").setInputFiles(fichier("depot.pdf"));
  await expect(page.getByText("Document ajouté, il sera lisible dans quelques minutes.")).toBeVisible();
});

test("un faux PDF est refusé avec un message simple", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents");
  await page.getByLabel("Ajouter un document").setInputFiles(fichier("faux.pdf"));
  await expect(page.getByText("Ce type de fichier n'est pas accepté. Choisissez un PDF ou une photo.")).toBeVisible();
});

test("le champ fichier accepte PDF et images sans forcer l'appareil photo", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents");
  const champ = page.getByLabel("Ajouter un document");
  await expect(champ).toHaveAttribute("accept", "application/pdf,image/*");
  await expect(champ).not.toHaveAttribute("capture", /.*/);
});

test("le fichier d'un document sans cookie répond 401, sans redirection", async ({ playwright, baseURL }) => {
  const contexte = await playwright.request.newContext({ baseURL });
  const r = await contexte.get(`/api/documents/${ID_DOCUMENT_CONSULTATION}/fichier`, { maxRedirects: 0 });
  expect(r.status()).toBe(401);
  await contexte.dispose();
});

test("le fichier est servi en ligne, sans cache ; un id inconnu donne 404", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  const ok = await page.request.get(`/api/documents/${ID_DOCUMENT_CONSULTATION}/fichier`);
  expect(ok.status()).toBe(200);
  expect(ok.headers()["content-type"]).toContain("application/pdf");
  expect(ok.headers()["content-disposition"]).toBe("inline");
  expect(ok.headers()["cache-control"]).toBe("private, no-store");
  expect((await ok.body()).subarray(0, 4).toString()).toBe("%PDF");
  const inconnu = await page.request.get("/api/documents/aaaaaaaa-0000-4000-8000-0000000000ff/fichier");
  expect(inconnu.status()).toBe(404);
});

test("la variante de téléchargement envoie un attachment nommé", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  const r = await page.request.get(`/api/documents/${ID_DOCUMENT_CONSULTATION}/fichier?telecharger=1`);
  expect(r.status()).toBe(200);
  expect(r.headers()["content-disposition"]).toBe("attachment; filename*=UTF-8''Facture%20de%20test.pdf");
});

test("la page d'un document affiche l'aperçu PDF", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto(`/documents/${ID_DOCUMENT_CONSULTATION}`);
  await expect(page.getByRole("heading", { name: "Facture de test.pdf" })).toBeVisible();
  await expect(page.locator("iframe[title]")).toHaveAttribute("src", `/api/documents/${ID_DOCUMENT_CONSULTATION}/fichier`);
  await expect(page.getByRole("link", { name: "Télécharger le fichier" })).toHaveAttribute("href", /\?telecharger=1$/);
  await expect(page.getByTestId("etiquettes-document")).toContainText("PDF");
  await expect(page.getByTestId("etiquettes-document")).toContainText("Pièce jointe d'un mail");
  await expect(page.getByRole("heading", { name: "Informations" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Poser une question dessus" })).toHaveAttribute("href", /^\/questions(\?|$)/);
});

test("la page d'un mail montre son texte brut, sans balise injectée, et la pièce jointe liée", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto(`/mails/${ID_MAIL_CONSULTATION}`);
  await expect(page.getByRole("heading", { name: "Votre facture" })).toBeVisible();
  const texte = page.getByTestId("texte-mail");
  await expect(texte).toContainText("Voici la facture <b>urgente</b>");
  await expect(texte.locator("b, script")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Classement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Écarter ce mail" })).toBeVisible();
  await page.getByRole("link", { name: "Facture de test.pdf" }).click();
  await expect(page).toHaveURL(`/documents/${ID_DOCUMENT_CONSULTATION}`);
});

test("un identifiant inconnu donne une page introuvable", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  const r = await page.goto("/mails/aaaaaaaa-0000-4000-8000-0000000000ff");
  expect(r?.status()).toBe(404);
});

test("Garder fait disparaître le mail de « À vérifier »", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents?onglet=a-verifier");
  const objet = `Appel de fonds ${info.project.name}`;
  const ligne = page.getByRole("listitem").filter({ hasText: objet });
  await expect(ligne).toBeVisible();
  await ligne.getByRole("button", { name: "Garder" }).click();
  await expect(page.getByText(objet)).toHaveCount(0);
  await page.goto("/documents");
  await expect(page.getByTestId("compteurs")).toContainText("mail");
  await expect(page.getByTestId("compteurs").getByRole("listitem")).toHaveCount(4);
});

test("Repêcher fait sortir le mail de « Écartés »", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents?onglet=ecartes");
  const objet = `Soldes ${info.project.name}`;
  const ligne = page.getByRole("listitem").filter({ hasText: objet });
  await expect(ligne).toBeVisible();
  await ligne.getByRole("button", { name: "Repêcher" }).click();
  await expect(page.getByText(objet)).toHaveCount(0);
});

test("la page d'un mail montre l'état réel de chaque pièce jointe", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto(`/mails/${ID_MAIL_CONSULTATION}`);
  const pieces = page.getByRole("listitem");
  await expect(pieces.filter({ hasText: "invitation.ics" })).toContainText(
    "non prise en charge : Format non pris en charge (invitation, carte de visite ou signature).",
  );
  await expect(pieces.filter({ hasText: "scan-refuse.pdf" })).toContainText("n'a pas pu être ajoutée : Paperless a refusé le fichier.");
  await expect(page.getByRole("link", { name: "Facture de test.pdf" })).toBeVisible();
});

test("« À regarder » liste le fichier refusé par Paperless, avec un lien vers son mail", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents");
  const aRegarder = page.getByTestId("a-regarder");
  await expect(aRegarder).toContainText("Pièce jointe d'un mail : Paperless a refusé le fichier.");
  await expect(aRegarder).toContainText("invitation.ics");
  await aRegarder.getByRole("link", { name: "scan-refuse.pdf" }).click();
  await expect(page).toHaveURL(`/mails/${ID_MAIL_CONSULTATION}`);
});

test("Progression : totaux exacts des mails en erreur (tri et indexation) et des pièces jointes non prises en charge", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents");
  const totaux = page.getByTestId("totaux-a-regarder");
  await expect(totaux).toContainText("2 mails en erreur");
  await expect(totaux).toContainText("1 pièce jointe non prise en charge");
  await expect(totaux).toContainText("1 document n'a pas pu être ajouté");
  // Drive non branché dans l'environnement de test : la tuile le dit au lieu d'afficher « 0 ».
  await expect(page.getByTestId("compteurs")).toContainText("Pas encore branché");
});

test("« Écarter ce mail » depuis la page d'un mail gardé à tort, en un geste", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto(`/mails/${idMailAEcarter(info.project.name)}`);
  await page.getByRole("button", { name: "Écarter ce mail" }).click();
  await expect(page.getByText("Ce mail est écarté (publicité, newsletter).")).toBeVisible();
  await expect(page.getByRole("button", { name: "Repêcher ce mail" })).toBeVisible();
  await page.goto("/documents?onglet=ecartes");
  await expect(page.getByText(`Lettre d'information ${info.project.name}`)).toBeVisible();
});

test("l'onglet actif est annoncé ; Progression par défaut", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents");
  const onglets = page.getByRole("tablist", { name: "Vues des documents" });
  await expect(onglets.getByRole("tab", { name: /Progression/ })).toHaveAttribute("aria-selected", "true");
  await expect(onglets.getByRole("tab", { name: /À vérifier/ })).toHaveAttribute("aria-selected", "false");
  await onglets.getByRole("tab", { name: /À vérifier/ }).click();
  await expect(page).toHaveURL(/\/documents\?onglet=a-verifier$/);
  await expect(onglets.getByRole("tab", { name: /À vérifier/ })).toHaveAttribute("aria-selected", "true");
  await expect(onglets.getByRole("tab", { name: /Progression/ })).toHaveAttribute("aria-selected", "false");
});

test("/documents?onglet=ecartes ouvre directement les écartés", async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  await page.goto("/documents?onglet=ecartes");
  const onglets = page.getByRole("tablist", { name: "Vues des documents" });
  await expect(onglets.getByRole("tab", { name: /Écartés/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Publicités et newsletters, mises de côté.")).toBeVisible();
  await expect(page.getByTestId("compteurs")).toHaveCount(0);
});

test("téléphone : aucun défilement horizontal sur les trois onglets, y compris à 360 px", async ({ page }, info) => {
  test.skip(info.project.name !== "telephone");
  await seConnecter(page, compteDuProjet("documents", info.project.name));
  // Largeur du Pixel 7, puis 360 px (petits téléphones) : ni la page ni un onglet ne débordent.
  for (const largeur of [0, 360]) {
    if (largeur) await page.setViewportSize({ width: largeur, height: 800 });
    for (const onglet of ["progression", "a-verifier", "ecartes"]) {
      await page.goto(`/documents?onglet=${onglet}`);
      await expect(page.getByRole("tab", { selected: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${onglet} ${largeur}`).toBe(true);
      const onglets = await page.getByRole("tab").evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth));
      expect(onglets, `${onglet} ${largeur} : libellé qui déborde de son onglet`).toEqual([true, true, true]);
    }
  }
});
