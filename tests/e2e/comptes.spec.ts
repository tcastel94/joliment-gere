// Tests e2e de l'écran « Comptes » (Bloc 2a) : chiffres du mois fabriqué (mars 2025, preparation-globale.ts) dans les
// trois vues, détail d'une ligne (une opération datée au mois n'affiche pas de jour), découpage d'un crédit, filtre
// par bien, reclassement d'une opération (catégorie, bien, semblables ; une mensualité garde son crédit ; le champ
// « Crédit » pose puis retire un crédit ; mois propre à chaque projet), lien « Crédits », dépôt de relevés OFX (compte
// inconnu puis nouveau compte, second dépôt déjà connu, fichier texte refusé, écart de solde annulé puis accepté),
// mois en cours et page sans session ; écran « À classer » (classer un groupe, confirmer un virement, classer
// autrement une opération proposée, créer une catégorie sur place, plus rien à classer pour le projet) ; écran « Année par année » (colonnes des années, année incomplète, bascule de vue, tableaux
// défilant dans la page sur téléphone).
// Les deux projets (pc, telephone) partagent la base : chaque relevé déposé porte un numéro de compte propre au projet.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { montantSigne } from "../../src/lib/comptes/affichage";
import { formaterDateParis } from "../../src/lib/dates";
import { formaterEuros } from "../../src/lib/montants";
import {
  ANNEE_ANCIENNE,
  COMPTE_ANNEE_ANCIENNE,
  compteDuProjet,
  marqueAClasser,
  marqueIa,
  moisIa,
  MOIS_COMPTES,
  moisAClasser,
  moisChoixCredit,
  moisReclassement,
  seConnecter,
  virementsAClasser,
} from "./comptes";

const euros = (centimes: number) => formaterEuros(centimes);

/** Numéro de compte OFX propre au projet et au test (`n` de 1 à 9). */
const numero = (projet: string, n: number) => `000000${projet === "pc" ? "01" : "02"}${String(n).padStart(3, "0")}`;

/** Relevé fabriqué xml-202.ofx, rattaché à un numéro de compte propre au projet. */
function releveFixture(projet: string): Buffer {
  const texte = readFileSync(path.resolve(__dirname, "../fixtures/ofx/xml-202.ofx"), "utf8");
  return Buffer.from(texte.replace("<ACCTID>00000000003</ACCTID>", `<ACCTID>${numero(projet, 1)}</ACCTID>`));
}

/** Petit OFX 2.x fabriqué : opérations (jour "AAAA-MM-JJ", montant décimal) et solde comptable. */
function genererOfx(acctid: string, ops: { jour: string; montant: string }[], solde: { montant: string; jour: string }): Buffer {
  const d = (jour: string) => jour.replace(/-/g, "");
  const lignes = ops
    .map(
      (o, i) =>
        `<STMTTRN><TRNTYPE>OTHER</TRNTYPE><DTPOSTED>${d(o.jour)}</DTPOSTED><TRNAMT>${o.montant}</TRNAMT>` +
        `<FITID>F${i}</FITID><NAME>CB Commerce Exemple</NAME></STMTTRN>`,
    )
    .join("\n");
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR</CURDEF>` +
      `<BANKACCTFROM><BANKID>20000</BANKID><ACCTID>${acctid}</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>` +
      `<BANKTRANLIST>\n${lignes}\n</BANKTRANLIST>` +
      `<LEDGERBAL><BALAMT>${solde.montant}</BALAMT><DTASOF>${d(solde.jour)}</DTASOF></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
  );
}

async function deposer(page: Page, nom: string, contenu: Buffer): Promise<void> {
  await page.getByLabel("Ajouter un relevé").setInputFiles({ name: nom, mimeType: "application/octet-stream", buffer: contenu });
}

/** Ligne d'une liste (entrées ou sorties) par son nom exact (pas par le texte de son détail ouvert). */
const ligne = (page: Page, liste: "entrees" | "sorties", nom: string) =>
  page
    .getByTestId(`liste-${liste}`)
    .getByTestId("ligne")
    .filter({ has: page.getByTestId("nom-ligne").and(page.getByText(nom, { exact: true })) });

/**
 * Opérations à classer du mois affiché (somme des lignes « À classer » des entrées et des sorties) ; le lien
 * « À classer (N) » donne, lui, le nombre de toute la base (revue finale, mineur 1) : non déterministe ici, où les deux
 * projets partagent la base, on vérifie seulement qu'il couvre au moins le mois.
 */
async function verifierAClasserDuMois(page: Page, n: number): Promise<void> {
  const duMois = async () => {
    let total = 0;
    for (const liste of ["entrees", "sorties"] as const) {
      const l = ligne(page, liste, "À classer");
      if ((await l.count()) === 0) continue;
      total += Number(/(\d+) opérations?/.exec((await l.textContent()) ?? "")?.[1] ?? Number.NaN);
    }
    return total;
  };
  await expect.poll(duMois).toBe(n);
  const lien = page.getByRole("link", { name: /^À classer \(\d+\)$/ });
  await expect(lien).toHaveAttribute("href", "/comptes/a-classer");
  const global = Number(/\((\d+)\)/.exec((await lien.textContent()) ?? "")?.[1]);
  expect(global).toBeGreaterThanOrEqual(n);
}

test.beforeEach(async ({ page }, info) => {
  await seConnecter(page, compteDuProjet("comptes", info.project.name));
});

test("vue foyer : totaux, lignes par catégorie, découpage du crédit, mois incomplet", async ({ page }) => {
  await page.goto(`/comptes?mois=${MOIS_COMPTES}`);
  await expect(page.getByRole("heading", { name: "Comptes", level: 1 })).toBeVisible();
  await expect(page.getByTestId("mois-affiche")).toHaveText("Mars 2025");
  await expect(page.getByTestId("chiffre-entrees")).toHaveText(`+ ${euros(332000)}`);
  await expect(page.getByTestId("chiffre-sorties")).toHaveText(`− ${euros(159500)}`);
  await expect(page.getByTestId("chiffre-resultat")).toHaveText(`+ ${euros(172500)}`);
  await expect(ligne(page, "entrees", "Salaires")).toContainText(euros(250000));
  await expect(ligne(page, "sorties", "Non réparti")).toContainText(euros(30000));
  await expect(ligne(page, "sorties", "À classer")).toContainText(euros(4500));
  await expect(ligne(page, "sorties", "Crédits")).toContainText(
    `dont capital ${euros(70000)} · intérêts ${euros(15000)} · assurance ${euros(5000)}`,
  );
  await expect(page.getByText("Transfert interne")).toHaveCount(0);
  // Mois passé : bandeau des comptes sans relevé ; pas de solde (seulement pour le mois en cours).
  await expect(page.getByTestId("mois-incomplet")).toContainText("Mois incomplet : il manque");
  await expect(page.getByTestId("mois-incomplet")).toContainText("Livret Exemple");
  await expect(page.getByTestId("chiffre-solde")).toHaveCount(0);
  await verifierAClasserDuMois(page, 1);
  await expect(page.getByRole("link", { name: "Année par année" })).toHaveAttribute("href", /^\/comptes\/annees/);
  await expect(page.getByRole("link", { name: "Crédits", exact: true })).toHaveAttribute("href", "/credits");
});

test("une ligne ouvre ses opérations ; une opération datée au mois n'affiche pas de jour", async ({ page }) => {
  await page.goto(`/comptes?mois=${MOIS_COMPTES}`);
  await ligne(page, "sorties", "Courses").getByRole("link").click();
  await expect(page).toHaveURL(/detail=sortie%3A|detail=sortie:/);
  const ops = page.getByTestId("operation");
  await expect(ops).toHaveCount(2);
  const auMois = ops.filter({ hasText: "Courses du mois Exemple" });
  await expect(auMois).toContainText("Mars 2025");
  await expect(auMois).not.toContainText("01/03");
  await expect(ops.filter({ hasText: "CB Marché Exemple" })).toContainText("12/03/2025");
  // La ligne « À classer » s'ouvre aussi.
  await ligne(page, "sorties", "À classer").getByRole("link").click();
  await expect(page.getByTestId("operation")).toHaveCount(1);
  await expect(page.getByTestId("operation")).toContainText("CB Inconnu Exemple");
});

test("vues maison et locatif, filtre par bien", async ({ page }) => {
  await page.goto(`/comptes?mois=${MOIS_COMPTES}`);
  await page.getByRole("tab", { name: "La maison" }).click();
  await expect(page.getByTestId("chiffre-entrees")).toHaveText(`+ ${euros(250000)}`);
  await expect(page.getByTestId("chiffre-sorties")).toHaveText(`− ${euros(20000)}`);
  await page.getByRole("tab", { name: "Le locatif" }).click();
  await expect(page).toHaveURL(/vue=locatif/);
  await expect(page.getByTestId("mois-affiche")).toHaveText("Mars 2025");
  await expect(page.getByTestId("chiffre-entrees")).toHaveText(`+ ${euros(82000)}`);
  await expect(page.getByTestId("chiffre-sorties")).toHaveText(`− ${euros(105000)}`);
  await expect(page.getByTestId("chiffre-resultat")).toHaveText(`− ${euros(23000)}`);
  await page.getByRole("link", { name: "Magny", exact: true }).click();
  await expect(page.getByTestId("chiffre-entrees")).toHaveText(`+ ${euros(0)}`);
  await page.getByRole("link", { name: "Chessy", exact: true }).click();
  await expect(page.getByTestId("chiffre-sorties")).toHaveText(`− ${euros(105000)}`);
  await expect(page.getByRole("link", { name: "Chessy", exact: true })).toHaveAttribute("aria-current", "true");
});

test("reclasser une opération (catégorie, bien, semblables) fait baisser le total de son ancienne catégorie", async ({ page }, info) => {
  const projet = info.project.name;
  await page.goto(`/comptes?mois=${moisReclassement(projet)}`);
  await expect(ligne(page, "sorties", "Courses")).toContainText(euros(6500));
  await expect(ligne(page, "sorties", "À classer")).toContainText(euros(1500));
  await ligne(page, "sorties", "Courses").getByRole("link").click();
  const op = page.getByTestId("operation").filter({ hasText: `CB Boulangerie Exemple ${projet}` });
  await op.getByLabel("Catégorie").selectOption({ label: "Loisirs" });
  await op.getByLabel("Bien").selectOption({ label: "BCR" });
  await op.getByLabel("Faire pareil pour les opérations semblables").check();
  await op.getByRole("button", { name: "Enregistrer" }).click();
  await expect(ligne(page, "sorties", "Courses")).toContainText(euros(4000));
  // La semblable encore à classer (15,00) a suivi : Loisirs = 25,00 + 15,00, plus de ligne « À classer ».
  await expect(ligne(page, "sorties", "Loisirs")).toContainText(euros(4000));
  await expect(ligne(page, "sorties", "À classer")).toHaveCount(0);
  await ligne(page, "sorties", "Loisirs").getByRole("link").click();
  const loisirs = page.getByTestId("operation");
  await expect(loisirs).toHaveCount(2);
  for (const o of await loisirs.all()) await expect(o).toContainText("BCR");
});

test("enregistrer une mensualité de crédit sans rien changer garde son découpage", async ({ page }, info) => {
  const projet = info.project.name;
  await page.goto(`/comptes?mois=${moisReclassement(projet)}`);
  const credits = ligne(page, "sorties", "Crédits");
  const decoupage = `dont capital ${euros(70000)} · intérêts ${euros(15000)} · assurance ${euros(5000)}`;
  await expect(credits).toContainText(decoupage);
  await credits.getByRole("link").click();
  const op = page.getByTestId("operation").filter({ hasText: `ECH Prêt Exemple ${projet}` });
  await op.getByLabel("Faire pareil pour les opérations semblables").check();
  const reponse = page.waitForResponse((r) => r.request().method() === "POST");
  await op.getByRole("button", { name: "Enregistrer" }).click();
  await reponse;
  await page.reload();
  await expect(ligne(page, "sorties", "Crédits")).toContainText(decoupage);
});

test("le champ « Crédit » pose puis retire le crédit d'une mensualité, et son découpage avec", async ({ page }, info) => {
  const projet = info.project.name;
  await page.goto(`/comptes?mois=${moisChoixCredit(projet)}`);
  const decoupage = `dont capital ${euros(70000)} · intérêts ${euros(15000)} · assurance ${euros(5000)}`;
  await expect(ligne(page, "sorties", "Crédits")).toContainText(euros(90000));
  await expect(ligne(page, "sorties", "Crédits")).not.toContainText("dont capital");
  // La ligne reste ouverte après un enregistrement : on ne l'ouvre qu'une fois.
  await ligne(page, "sorties", "Crédits").getByRole("link").click();
  const enregistrer = async (choix: string) => {
    const op = page.getByTestId("operation").filter({ hasText: `ECH Prêt Choix ${projet}` });
    // « Garder » est le choix par défaut : rien ne change tant qu'on ne choisit pas autre chose.
    // Liste par son nom de champ : le libellé « Crédit » se retrouve aussi dans la liste des catégories (« Crédits »).
    const listeCredit = op.locator('select[name="creditId"]');
    await expect(listeCredit).toHaveAccessibleName(/^Crédit/);
    await expect(listeCredit).toHaveValue("");
    await listeCredit.selectOption({ label: choix });
    await op.getByRole("button", { name: "Enregistrer" }).click();
  };
  await enregistrer("Prêt Exemple");
  await expect(ligne(page, "sorties", "Crédits")).toContainText(decoupage);
  await enregistrer("Aucun");
  await expect(ligne(page, "sorties", "Crédits")).not.toContainText("dont capital");
  await expect(ligne(page, "sorties", "Crédits")).toContainText(euros(90000));
});

test("dépôt d'un relevé : compte inconnu, nouveau compte, puis second dépôt déjà connu", async ({ page }, info) => {
  const projet = info.project.name;
  await page.goto("/comptes");
  const releve = releveFixture(projet);
  await deposer(page, "releve.ofx", releve);
  await expect(page.getByText(`À quel compte appartient ce relevé (numéro finissant par ${numero(projet, 1).slice(-4)}) ?`)).toBeVisible();
  await page.getByLabel("Nouveau compte").check();
  await page.getByLabel("Banque").fill("Banque Exemple");
  await page.getByLabel("Nom du compte").fill(`Compte test ${projet}`);
  await page.getByLabel("Titulaire").selectOption({ label: "Commun" });
  await page.getByLabel("Type").selectOption({ label: "Compte courant" });
  await page.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(page.getByTestId("comptes-rendus")).toContainText(
    `Compte « Compte test ${projet} », relevé du 01/03/2024 au 31/03/2024 : 6 opérations ajoutées`,
  );
  await expect(page.getByTestId("comptes-rendus")).toContainText("Premier relevé de ce compte : solde enregistré.");

  await deposer(page, "releve.ofx", releve);
  await expect(page.getByTestId("comptes-rendus")).toContainText("6 déjà connues");
});

test("un fichier texte est refusé avec un message simple", async ({ page }) => {
  await page.goto("/comptes");
  await deposer(page, "notes.txt", Buffer.from("Bonjour, ceci n'est pas un relevé."));
  await expect(page.getByTestId("comptes-rendus")).toContainText("Ce fichier n'est pas un relevé OFX lisible.");
});

test("écart de solde : annuler n'importe rien, « Importer quand même » importe en le signalant", async ({ page }, info) => {
  const acct = numero(info.project.name, 2);
  const premier = genererOfx(
    acct,
    Array.from({ length: 10 }, (_, i) => ({ jour: `2024-06-${String(i + 1).padStart(2, "0")}`, montant: "-10.00" })),
    { montant: "500.00", jour: "2024-06-10" },
  );
  // Solde annoncé 457,66 au lieu des 470,00 attendus : le second relevé ne raccorde pas.
  const second = genererOfx(
    acct,
    Array.from({ length: 6 }, (_, i) => ({ jour: `2024-06-${i + 15}`, montant: "-5.00" })),
    { montant: "457.66", jour: "2024-06-20" },
  );
  await page.goto("/comptes");
  await deposer(page, "juin-1.ofx", premier);
  await page.getByLabel("Nouveau compte").check();
  await page.getByLabel("Banque").fill("Banque Exemple");
  await page.getByLabel("Nom du compte").fill(`Compte écart ${info.project.name}`);
  await page.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(page.getByTestId("comptes-rendus")).toContainText("10 opérations ajoutées");

  await deposer(page, "juin-2.ofx", second);
  await expect(page.getByText("Le solde ne raccorde pas avec le relevé précédent.")).toBeVisible();
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByTestId("comptes-rendus")).toContainText("Relevé non importé.");

  await deposer(page, "juin-2.ofx", second);
  await page.getByRole("button", { name: "Importer quand même" }).click();
  await expect(page.getByTestId("comptes-rendus")).toContainText("6 opérations ajoutées");
  await expect(page.getByTestId("comptes-rendus")).toContainText("Importé avec un écart de solde signalé.");

  // L'écart accepté reste affiché avec le compte (vue foyer), avec sa date et son montant signé. La date est celle de
  // l'import, lue juste avant et juste après l'affichage : le test reste juste si minuit (Paris) passe entre les deux.
  const avant = formaterDateParis(new Date());
  await page.goto("/comptes");
  const ligne = page.getByTestId("ecarts-acceptes").getByText(`Compte écart ${info.project.name} : `);
  await expect(ligne).toBeVisible();
  const lue = await ligne.textContent();
  const apres = formaterDateParis(new Date());
  expect(
    [avant, apres].map((jour) => `Compte écart ${info.project.name} : écart de solde accepté le ${jour} (${montantSigne(-1234)}).`),
  ).toContain(lue?.trim());
  await page.getByRole("tab", { name: "La maison" }).click();
  await expect(page.getByTestId("ecarts-acceptes")).toHaveCount(0);
});

test("solde des comptes : affiché pour le mois en cours, comptes sans relevé nommés à part", async ({ page }, info) => {
  const acct = numero(info.project.name, 3);
  await page.goto("/comptes");
  await deposer(page, "solde.ofx", genererOfx(acct, [{ jour: "2024-09-02", montant: "-1.00" }], { montant: "321.00", jour: "2024-09-02" }));
  await page.getByLabel("Nouveau compte").check();
  await page.getByLabel("Banque").fill("Banque Exemple");
  await page.getByLabel("Nom du compte").fill(`Compte solde ${info.project.name}`);
  await page.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(page.getByTestId("comptes-rendus")).toContainText("1 opération ajoutée");
  await page.reload();
  await expect(page.getByTestId("chiffre-solde")).toBeVisible();
  // Toujours l'année ; deux dates quand les soldes des comptes ne sont pas du même jour (mineur 2).
  await expect(
    page.getByText(/^Solde des comptes (au \d{2}\/\d{2}\/\d{4}|entre le \d{2}\/\d{2}\/\d{4} et le \d{2}\/\d{2}\/\d{4})$/),
  ).toBeVisible();
  // Le « Livret Exemple » (preparation-globale.ts) n'a aucun relevé : il est nommé (« pas de solde connu »), non compté.
  await expect(page.getByTestId("solde-sans-releve")).toContainText("Livret Exemple");
  await expect(page.getByTestId("solde-sans-releve")).toContainText(": pas de solde connu.");
});

test("mois en cours : chiffres provisoires, sans bandeau « Mois incomplet »", async ({ page }) => {
  await page.goto("/comptes");
  await expect(page.getByText("Mois en cours : chiffres provisoires.")).toBeVisible();
  await expect(page.getByTestId("mois-incomplet")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Mois suivant" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: "Comptes" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

// Écran « Année par année » (dont le sélecteur résultat / entrées / sorties du tableau mois par mois) : seule l'année ANNEE_ANCIENNE (preparation-globale.ts) est vérifiée en montants ; les autres
// années reçoivent des opérations d'autres tests, seules leurs colonnes sont vérifiées.
test.describe("écran « Année par année »", () => {
  const anneeCourante = Number(new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", year: "numeric" }).format(new Date()));
  /** Cellule (ligne par son en-tête exact, colonne par l'année) d'un tableau. */
  const cellule = (page: Page, tableau: string, ligneNom: string, annee: number) =>
    page
      .getByTestId(tableau)
      .getByTestId("ligne")
      .filter({ has: page.getByRole("rowheader", { name: ligneNom, exact: true }) })
      .locator(`td[data-annee="${annee}"]`);

  test("années en colonnes, année incomplète signalée, la vue change les chiffres", async ({ page }) => {
    await page.goto(`/comptes?mois=${MOIS_COMPTES}`);
    await page.getByRole("link", { name: "Année par année" }).click();
    await expect(page).toHaveURL(/\/comptes\/annees$/);
    await expect(page.getByRole("heading", { name: "Année par année", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Tout le foyer" })).toHaveAttribute("aria-selected", "true");

    const totaux = page.getByTestId("tableau-totaux");
    for (let a = ANNEE_ANCIENNE; a <= anneeCourante; a++) {
      await expect(totaux.getByRole("columnheader", { name: new RegExp(`^${a}`) })).toBeVisible();
    }
    await expect(totaux.locator(`th[data-annee="${anneeCourante}"]`)).toContainText("en cours");
    await expect(totaux.locator(`th[data-annee="${ANNEE_ANCIENNE}"]`)).toContainText("incomplet");
    const mention = page.getByTestId("annees-incompletes").getByRole("listitem").filter({ hasText: `${ANNEE_ANCIENNE} incomplet : il manque` });
    await expect(mention).toContainText(COMPTE_ANNEE_ANCIENNE);
    // Année en cours : le « Livret Exemple » (jamais de relevé) manque sur les mois écoulés (aucun en janvier).
    if (new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", month: "numeric" }).format(new Date()) !== "1") {
      const enCours = page.getByTestId("annees-incompletes").getByRole("listitem").filter({ hasText: `${anneeCourante} en cours : il manque` });
      await expect(enCours).toContainText("Livret Exemple");
    }
    // Une année incomplète n'est pas comparée (ni la suivante).
    await expect(cellule(page, "tableau-totaux", "Écart avec l'année d'avant", ANNEE_ANCIENNE)).toHaveText("—");
    await expect(cellule(page, "tableau-totaux", "Écart avec l'année d'avant", ANNEE_ANCIENNE + 1)).toHaveText("—");

    await expect(cellule(page, "tableau-totaux", "Entrées", ANNEE_ANCIENNE)).toHaveText(euros(240000));
    await expect(cellule(page, "tableau-totaux", "Sorties", ANNEE_ANCIENNE)).toHaveText(euros(25000));
    await expect(cellule(page, "tableau-totaux", "Résultat", ANNEE_ANCIENNE)).toHaveText(`+ ${euros(215000)}`);
    await expect(cellule(page, "tableau-categories", "Salaires", ANNEE_ANCIENNE)).toHaveText(euros(180000));
    await expect(cellule(page, "tableau-mois", "Mars", ANNEE_ANCIENNE)).toHaveText(`+ ${euros(180000)}`);

    // Le sélecteur du tableau mois par mois : résultat (défaut), entrées, sorties.
    await expect(cellule(page, "tableau-mois", "Mai", ANNEE_ANCIENNE)).toHaveText(`− ${euros(25000)}`);
    await page.getByRole("tab", { name: "Sorties", exact: true }).click();
    await expect(page).toHaveURL(/\/comptes\/annees\?mesure=sorties$/);
    await expect(page.getByRole("tab", { name: "Sorties", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(cellule(page, "tableau-mois", "Mai", ANNEE_ANCIENNE)).toHaveText(euros(25000));
    await expect(cellule(page, "tableau-mois", "Mars", ANNEE_ANCIENNE)).toHaveText(euros(0));
    await page.getByRole("tab", { name: "Entrées", exact: true }).click();
    await expect(cellule(page, "tableau-mois", "Mars", ANNEE_ANCIENNE)).toHaveText(euros(180000));
    await page.getByRole("tab", { name: "Résultat", exact: true }).click();
    await expect(page).toHaveURL(/\/comptes\/annees$/);

    await page.getByRole("tab", { name: "Le locatif" }).click();
    await expect(page).toHaveURL(/\/comptes\/annees\?vue=locatif$/);
    await expect(cellule(page, "tableau-totaux", "Entrées", ANNEE_ANCIENNE)).toHaveText(euros(60000));
    await expect(cellule(page, "tableau-categories", "Loyers", ANNEE_ANCIENNE)).toHaveText(euros(60000));
    await expect(cellule(page, "tableau-mois", "Mars", ANNEE_ANCIENNE)).toHaveText(euros(0));
    await expect(page.getByRole("link", { name: "Retour aux comptes" })).toHaveAttribute("href", "/comptes?vue=locatif");

    await page.getByRole("tab", { name: "La maison" }).click();
    await expect(cellule(page, "tableau-totaux", "Entrées", ANNEE_ANCIENNE)).toHaveText(euros(180000));
    await expect(cellule(page, "tableau-totaux", "Sorties", ANNEE_ANCIENNE)).toHaveText(euros(25000));
  });

  test("vue inconnue : tout le foyer ; les tableaux défilent sans élargir la page", async ({ page }) => {
    await page.goto("/comptes/annees?vue=nimporte&mesure=nimporte");
    await expect(page.getByRole("tab", { name: "Tout le foyer" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Résultat", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(cellule(page, "tableau-totaux", "Entrées", ANNEE_ANCIENNE)).toHaveText(euros(240000));
    const debordement = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(debordement).toBeLessThanOrEqual(0);
  });
});

// Contexte neuf, jamais connecté (le contexte du test a reçu une session dans beforeEach).
test("sans session, la page renvoie vers la connexion", async ({ browser, baseURL }) => {
  const contexte = await browser.newContext({ baseURL });
  const page = await contexte.newPage();
  await page.goto("/comptes");
  await expect(page).toHaveURL(/\/connexion$/);
  await page.goto("/comptes/annees");
  await expect(page).toHaveURL(/\/connexion$/);
  await contexte.close();
});

// Écran « À classer » : chaque projet travaille sur ses propres opérations (mois `moisAClasser`, libellés marqués
// « AC <projet> », montants de virement distincts), en série et dans cet ordre : chaque test part de l'état laissé par le
// précédent. Les deux projets et les autres tests partagent la base : d'autres opérations à classer (relevés déposés,
// « CB Inconnu Exemple »…) restent présentes, si bien que l'état vide « Tout est classé. » n'est pas atteignable ici de
// façon sûre ; il est vérifié au rendu (tests/unit/a-classer.test.ts). Le dernier test vérifie qu'il ne reste plus rien
// du projet.
test.describe.serial("écran « À classer »", () => {
  /** Groupes dont le libellé (pas le texte des listes) contient `libelle`. */
  const groupe = (page: Page, libelle: string) =>
    page.getByTestId("groupe").filter({ has: page.getByTestId("libelle-groupe").filter({ hasText: libelle }) });
  const virement = (page: Page, centimes: number) => page.getByTestId("virement").filter({ hasText: euros(centimes) });

  async function classer(page: Page, libelle: string, categorie: string): Promise<void> {
    const g = groupe(page, libelle);
    await g.getByLabel(/^Catégorie/).selectOption({ label: categorie });
    await g.getByRole("button", { name: "Classer" }).click();
    await expect(g).toHaveCount(0);
  }

  test("classer un groupe le fait disparaître et baisse d'autant les opérations à classer du mois", async ({ page }, info) => {
    const projet = info.project.name;
    const m = marqueAClasser(projet);
    await page.goto(`/comptes?mois=${moisAClasser(projet)}`);
    await verifierAClasserDuMois(page, 9);
    await page.getByRole("link", { name: /^À classer \(\d+\)$/ }).click();
    await expect(page).toHaveURL(/\/comptes\/a-classer$/);
    await expect(page.getByRole("heading", { name: "À classer", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Retour aux comptes" })).toHaveAttribute("href", "/comptes");
    const nomMois = projet === "pc" ? "juin 2025" : "juillet 2025";
    await expect(groupe(page, `PRLV Assurance ${m}`)).toContainText(`3 opérations, en ${nomMois}`);
    await expect(groupe(page, `PRLV Assurance ${m}`)).toContainText(`− ${euros(6000)}`);
    await expect(groupe(page, `CB Librairie ${m}`)).toContainText(
      projet === "pc" ? "2 opérations, de janvier 2025 à juin 2025" : "2 opérations, de février 2025 à juillet 2025",
    );
    await expect(groupe(page, `CB Fleuriste ${m}`)).toContainText(`1 opération, en ${nomMois}`);
    await classer(page, `PRLV Assurance ${m}`, "Charges de copropriété");
    await page.goto(`/comptes?mois=${moisAClasser(projet)}`);
    await verifierAClasserDuMois(page, 6);
  });

  test("confirmer un virement retire la paire", async ({ page }, info) => {
    const projet = info.project.name;
    const m = marqueAClasser(projet);
    const { confirme } = virementsAClasser(projet);
    await page.goto("/comptes/a-classer");
    const v = virement(page, confirme);
    await expect(v).toContainText(
      `${euros(confirme)} sortis de Compte joint Exemple le 3, entrés sur Livret Exemple le 4 ${projet === "pc" ? "juin" : "juillet"} 2025 : c'est un virement entre vos comptes ?`,
    );
    const toujours = v.getByLabel("Faire pareil à l'avenir pour ces deux libellés");
    await expect(toujours).not.toBeChecked();
    await expect(v).toContainText(
      "Les prochaines sorties de Compte joint Exemple et les prochaines entrées sur Livret Exemple portant exactement ces mêmes libellés",
    );
    await v.getByRole("button", { name: "Oui" }).click();
    await expect(v).toHaveCount(0);
    await expect(groupe(page, `VIR Epargne ${m}`)).toHaveCount(0);
    await expect(groupe(page, `VIR Recu ${m}`)).toHaveCount(0);
    await page.goto(`/comptes?mois=${moisAClasser(projet)}`);
    await verifierAClasserDuMois(page, 4);
  });

  test("classer autrement l'une des deux opérations retire aussi la proposition", async ({ page }, info) => {
    const projet = info.project.name;
    const m = marqueAClasser(projet);
    const { autrement } = virementsAClasser(projet);
    await page.goto("/comptes/a-classer");
    await expect(virement(page, autrement)).toHaveCount(1);
    await classer(page, `VIR Divers ${m}`, "Loisirs");
    await expect(virement(page, autrement)).toHaveCount(0);
    // L'entrée reste à classer, dans son groupe.
    await expect(groupe(page, `VIR Arrivee ${m}`)).toHaveCount(1);
  });

  test("créer une catégorie sur place ; un nom existant reprend la catégorie", async ({ page }, info) => {
    const projet = info.project.name;
    const m = marqueAClasser(projet);
    const nouvelle = `Abonnements ${m}`;
    await page.goto("/comptes/a-classer");
    const librairie = groupe(page, `CB Librairie ${m}`);
    await librairie.getByLabel(/^Catégorie/).selectOption({ label: "Nouvelle catégorie…" });
    await librairie.getByLabel("Nom de la nouvelle catégorie").fill(nouvelle);
    await librairie.getByLabel(/^Type/).selectOption({ label: "Vie courante" });
    await librairie.getByRole("button", { name: "Classer" }).click();
    await expect(librairie).toHaveCount(0);

    // « loisirs » existe déjà sous le nom « Loisirs » : elle est reprise, pas créée une seconde fois.
    const fleuriste = groupe(page, `CB Fleuriste ${m}`);
    await fleuriste.getByLabel(/^Catégorie/).selectOption({ label: "Nouvelle catégorie…" });
    await fleuriste.getByLabel("Nom de la nouvelle catégorie").fill("  loisirs ");
    await fleuriste.getByLabel(/^Type/).selectOption({ label: "Autre" });
    await fleuriste.getByRole("button", { name: "Classer" }).click();
    await expect(fleuriste).toHaveCount(0);

    const liste = groupe(page, `VIR Arrivee ${m}`).getByLabel(/^Catégorie/);
    await expect(liste.locator("option", { hasText: nouvelle })).toHaveCount(1);
    await expect(liste.locator("option").filter({ hasText: /^loisirs$/ })).toHaveCount(0);

    // Dans le mois du projet : 12,00 sous la nouvelle catégorie, 35,00 + 730,00 (ou 740,00) sous « Loisirs ».
    await page.goto(`/comptes?mois=${moisAClasser(projet)}`);
    await expect(ligne(page, "sorties", nouvelle)).toContainText(euros(1200));
    await expect(ligne(page, "sorties", "Loisirs")).toContainText(euros(3500 + virementsAClasser(projet).autrement));
    await verifierAClasserDuMois(page, 1);
  });

  test("plus rien à classer pour le projet une fois ses derniers groupes classés", async ({ page }, info) => {
    const projet = info.project.name;
    const m = marqueAClasser(projet);
    await page.goto("/comptes/a-classer");
    await classer(page, `VIR Arrivee ${m}`, "Salaires");
    await expect(groupe(page, m)).toHaveCount(0);
    for (const centimes of Object.values(virementsAClasser(projet))) await expect(virement(page, centimes)).toHaveCount(0);
    await page.goto(`/comptes?mois=${moisAClasser(projet)}`);
    await verifierAClasserDuMois(page, 0);
  });
});

// Écran « Classé par l'IA » : chaque projet relit ses deux groupes (libellés marqués « IA <projet> »), en série.
test.describe.serial("écran « Classé par l'IA »", () => {
  const groupeIa = (page: Page, libelle: string) =>
    page.getByTestId("groupe-ia").filter({ has: page.getByTestId("libelle-groupe-ia").filter({ hasText: libelle }) });

  test("le lien de l'écran Comptes y mène ; le groupe peu sûr est corrigé, ses opérations suivent", async ({ page }, info) => {
    const projet = info.project.name;
    await page.goto(`/comptes?mois=${moisIa(projet)}`);
    await expect(ligne(page, "sorties", "Divers")).toContainText(euros(3000));
    await page.getByRole("link", { name: /^Classé par l'IA, à relire \(\d+\)$/ }).click();
    await expect(page).toHaveURL(/\/comptes\/classe-par-ia$/);
    await expect(page.getByRole("heading", { name: "Classé par l'IA", level: 1 })).toBeVisible();

    const g = groupeIa(page, `VIR Mystere ${marqueIa(projet)}`);
    await expect(g).toContainText("Peu sûr");
    await expect(g).toContainText("1 opération");
    await expect(g.getByRole("button", { name: "Valider" })).toBeVisible();
    await g.getByLabel(/^Catégorie/).selectOption({ label: "Loisirs" });
    await g.getByRole("button", { name: "Corriger" }).click();
    await expect(g).toHaveCount(0);

    await page.goto(`/comptes?mois=${moisIa(projet)}`);
    await expect(ligne(page, "sorties", "Loisirs")).toContainText(euros(3000));
    await expect(ligne(page, "sorties", "Divers")).toHaveCount(0);
  });

  test("le tri « les plus fournis d'abord » se choisit par un lien, une valeur inconnue retombe sur le tri par défaut", async ({ page }, info) => {
    const projet = info.project.name;
    await page.goto("/comptes/classe-par-ia");
    await expect(page.getByText("Groupes à relire, les moins sûrs d'abord")).toBeVisible();
    await page.getByRole("link", { name: "Les plus fournis d'abord" }).click();
    await expect(page).toHaveURL(/\/comptes\/classe-par-ia\?tri=volume$/);
    await expect(page.getByText("Groupes à relire, les plus fournis d'abord")).toBeVisible();
    // Le groupe de deux opérations de ce projet est bien dans la liste triée par volume.
    await expect(groupeIa(page, `CB Boulangerie ${marqueIa(projet)}`)).toContainText("2 opérations");
    // Une valeur inconnue retombe sur le tri par défaut.
    await page.goto("/comptes/classe-par-ia?tri=nimporte");
    await expect(page.getByText("Groupes à relire, les moins sûrs d'abord")).toBeVisible();
    await page.getByRole("link", { name: "Les plus fournis d'abord" }).click();
    await page.getByRole("link", { name: "Les moins sûrs d'abord" }).click();
    await expect(page).toHaveURL(/\/comptes\/classe-par-ia$/);
  });

  test("le groupe sûr se valide tel quel et quitte la liste", async ({ page }, info) => {
    const projet = info.project.name;
    await page.goto("/comptes/classe-par-ia");
    const g = groupeIa(page, `CB Boulangerie ${marqueIa(projet)}`);
    await expect(g).toContainText("Sûr");
    await expect(g).toContainText("2 opérations");
    await expect(g).toContainText(montantSigne(-1000));
    await g.getByRole("button", { name: "Valider" }).click();
    await expect(g).toHaveCount(0);
    await page.goto(`/comptes?mois=${moisIa(projet)}`);
    await expect(ligne(page, "sorties", "Courses")).toContainText(euros(1000));
  });

  test("sans session, l'écran renvoie à la connexion", async ({ browser, baseURL }) => {
    const contexte = await browser.newContext({ baseURL });
    const page = await contexte.newPage();
    await page.goto("/comptes/classe-par-ia");
    await expect(page).toHaveURL(/\/connexion$/);
    await contexte.close();
  });
});
