// Tests de la lecture du grand livre (onglet COMPTES du classeur) et de la proposition des tables de correspondance.
// Le classeur est toujours fabriqué ici, en mémoire, avec exceljs : comptes, catégories et montants inventés.
import ExcelJS from "exceljs";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  Correspondance,
  ecrireCorrespondance,
  lireCorrespondance,
  proposerCorrespondance,
  type Correspondance as TypeCorrespondance,
} from "@/lib/classeur/correspondance";
import { chargerClasseur, ErreurClasseur, lireGrandLivre, lireGrandLivreDuClasseur, type LigneClasseur } from "@/lib/classeur/lecture";

type Cellule = ExcelJS.CellValue;
type LigneFabriquee = [Cellule, Cellule, Cellule, Cellule, Cellule, Cellule, Cellule, Cellule];

const EN_TETE = ["ANNEE", "Mois", "compte", "Catégorie", "Statut", "Montant", "Sous-catégorie", "Commentaires"];

/** Les 14 lignes du grand livre fabriqué (lignes 27 à 40 du tableur), chacune couvrant un cas. */
const LIGNES: LigneFabriquee[] = [
  [2019, 1, "Compte Exemple A", "JM - Chessy Charges", "Passé", 12.34, "Taxe exemple", ""], // 27 gardée
  [2019, "Mars", "Compte Exemple A", "JM - chessy Revenus", "PASsé", 500, "Loyer exemple", "note"], // 28 gardée, mois 3
  [2019, "févr.", "Compte Exemple B", "", "passé", { formula: "1+1", result: 2 }, "Sans catégorie", ""], // 29 gardée
  [2020, 4, "Compte Exemple A", "XX - Bien Charges", "Prévisionnel", 10, "Prévu", ""], // 30 previsionnel
  [2020, 5, "Compte Exemple A", "XX - Bien Charges", "Dans CB", 7.5, "Détail carte", ""], // 31 statut_divers
  [2020, 6, "TOTAL", "", "", 999, "", ""], // 32 total (compte)
  [2020, 7, "Compte Exemple A", "total mensuel", "Passé", 100, "", ""], // 33 total (catégorie)
  [2020, 8, "Compte Exemple A", "XX - Bien Charges", "Passé", null, "Sans montant", ""], // 34 sans_montant
  [2020, "Brumaire", "Compte Exemple A", "XX - Bien Charges", "Passé", 1, "Mois illisible", ""], // 35 date_illisible
  [1999, 1, "Compte Exemple A", "XX - Bien Charges", "Passé", 1, "Année hors bornes", ""], // 36 date_illisible
  [2021, 12, "Compte Exemple A", "XX - Bien Charges", "PASSÉ", -0.005, "Arrondi", ""], // 37 gardée, -1
  [2021, 11, "Compte Exemple A", "XX - Bien Charges", "Passé", { formula: "A1*2" } as Cellule, "Formule sans résultat", ""], // 38 sans_montant
  [2021, 10, "Compte Exemple A", "XX - Bien Charges", "Passé", { formula: "1/0", result: { error: "#DIV/0!" } } as Cellule, "Erreur", ""], // 39 sans_montant
  [2021, 9, "Compte Exemple B", "XX - Bien Charges", "Passé", 1.005, "Arrondi haut", ""], // 40 gardée, 101
];

/** Classeur fabriqué : onglets « Divers » puis « COMPTES » (liste des comptes en haut, en-tête en ligne 26). */
async function fabriquer(options: { sansComptes?: boolean; sansEnTete?: boolean; lignes?: LigneFabriquee[] } = {}): Promise<Buffer> {
  const classeur = new ExcelJS.Workbook();
  const divers = classeur.addWorksheet("Divers");
  divers.addRow(["Note privée", 123.45]);
  if (!options.sansComptes) {
    const f = classeur.addWorksheet("COMPTES");
    f.getCell("A1").value = "Comptes";
    f.getCell("A2").value = "Compte Exemple A";
    f.getCell("B2").value = 1000;
    // Décalé d'une colonne : l'en-tête n'est pas forcément en colonne A.
    if (!options.sansEnTete) f.getRow(26).values = [undefined, "", ...EN_TETE];
    (options.lignes ?? LIGNES).forEach((l, i) => {
      f.getRow(27 + i).values = [undefined, "", ...l];
    });
  }
  classeur.addWorksheet("RECAP").addRow(["Récapitulatif"]);
  return Buffer.from(await classeur.xlsx.writeBuffer());
}

afterEach(() => vi.restoreAllMocks());

describe("lireGrandLivre", () => {
  test("lignes gardées, montants en centimes et motifs d'écart", async () => {
    const { lignes, ecartees, diverses } = await lireGrandLivre(await fabriquer());
    expect(lignes.map((l) => [l.numero, l.annee, l.mois, l.montantCentimes])).toEqual([
      [27, 2019, 1, 1234],
      [28, 2019, 3, 50000],
      [29, 2019, 2, 200],
      [37, 2021, 12, -1],
      [40, 2021, 9, 101],
    ]);
    expect(lignes[0]).toEqual({
      numero: 27,
      annee: 2019,
      mois: 1,
      compte: "Compte Exemple A",
      categorie: "JM - Chessy Charges",
      statut: "Passé",
      montantCentimes: 1234,
      sousCategorie: "Taxe exemple",
      commentaire: "",
    });
    expect(lignes[1]!.statut).toBe("PASsé");
    expect(lignes[2]!.categorie).toBe("");
    expect(ecartees).toEqual([
      { numero: 30, annee: 2020, motif: "previsionnel" },
      { numero: 31, annee: 2020, motif: "statut_divers" },
      { numero: 32, annee: 2020, motif: "total" },
      { numero: 33, annee: 2020, motif: "total" },
      { numero: 34, annee: 2020, motif: "sans_montant" },
      { numero: 35, annee: 2020, motif: "date_illisible" },
      { numero: 36, annee: null, motif: "date_illisible" },
      { numero: 38, annee: 2021, motif: "sans_montant" },
      { numero: 39, annee: 2021, motif: "sans_montant" },
    ]);
    // La ligne de statut divers est rendue en entier : Jeff peut décider de l'importer.
    expect(diverses).toEqual([expect.objectContaining({ numero: 31, statut: "Dans CB", montantCentimes: 750 })]);
  });

  test("arrondi au centime, à partir de zéro, sans artefact de flottant ; un zéro reste un montant", async () => {
    const montants = [12.34, 1.005, -0.005, 0.004, -12.345, 0, 0.1 + 0.2];
    const lignes = montants.map((m, i): LigneFabriquee => [2019, i + 1, "Compte Exemple A", "", "Passé", m, "", ""]);
    const { lignes: lues } = await lireGrandLivre(await fabriquer({ lignes }));
    expect(lues.map((l) => l.montantCentimes)).toEqual([1234, 101, -1, 0, -1235, 0, 30]);
    expect(lues.every((l) => !Object.is(l.montantCentimes, -0))).toBe(true);
  });

  test("mois : nombre, texte numérique, nom ou abréviation française, toute casse", async () => {
    const mois: Cellule[] = ["JANVIER", "fév", "Mars", "avr.", "mai", "Juin", "juil", "AOÛT", "sept.", "10", "Nov", "décembre"];
    const lignes = mois.map((m): LigneFabriquee => [2019, m, "Compte Exemple A", "", "Passé", 1, "", ""]);
    const { lignes: lues } = await lireGrandLivre(await fabriquer({ lignes }));
    expect(lues.map((l) => l.mois)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  test("mois ambigu (« ju ») ou hors bornes (13) → date illisible ; ligne entièrement vide ignorée", async () => {
    const lignes: LigneFabriquee[] = [
      [2019, "ju", "Compte Exemple A", "", "Passé", 1, "", ""],
      [2019, 13, "Compte Exemple A", "", "Passé", 1, "", ""],
      [null, null, null, null, null, null, null, "commentaire seul"],
      [2019.5, 1, "Compte Exemple A", "", "Passé", 1, "", ""],
    ];
    const { lignes: lues, ecartees } = await lireGrandLivre(await fabriquer({ lignes }));
    expect(lues).toEqual([]);
    expect(ecartees).toEqual([
      { numero: 27, annee: 2019, motif: "date_illisible" },
      { numero: 28, annee: 2019, motif: "date_illisible" },
      { numero: 30, annee: null, motif: "date_illisible" },
    ]);
  });

  test("onglet COMPTES absent → erreur claire", async () => {
    await expect(lireGrandLivre(await fabriquer({ sansComptes: true }))).rejects.toThrow(
      new ErreurClasseur("Le classeur n'a pas d'onglet nommé « COMPTES »."),
    );
  });

  test("en-tête introuvable → erreur claire", async () => {
    await expect(lireGrandLivre(await fabriquer({ sansEnTete: true }))).rejects.toThrow(
      new ErreurClasseur(
        "L'en-tête du grand livre est introuvable dans l'onglet COMPTES (Année, Mois, Compte, Catégorie, Statut, Montant, Sous-Catégorie, Commentaires).",
      ),
    );
  });

  test("fichier qui n'est pas un classeur → erreur claire", async () => {
    await expect(lireGrandLivre(Buffer.from("pas un classeur"))).rejects.toThrow(
      new ErreurClasseur("Ce fichier n'est pas un classeur Excel lisible."),
    );
  });

  test("espion : seule la feuille COMPTES est demandée et lue, jamais « Divers » ni une autre", async () => {
    const classeur = await chargerClasseur(await fabriquer());
    const proto = Object.getPrototypeOf(classeur) as ExcelJS.Workbook;
    const demandes: unknown[] = [];
    const getWorksheet = proto.getWorksheet;
    vi.spyOn(proto, "getWorksheet").mockImplementation(function (this: ExcelJS.Workbook, id?: number | string) {
      demandes.push(id);
      return getWorksheet.call(this, id);
    });
    const parcours = vi.spyOn(proto, "eachSheet");
    const liste = vi.spyOn(proto, "worksheets", "get");

    // Toute lecture d'une feuille (lignes, cellules, colonnes, dimensions) note le nom de la feuille lue.
    const feuillesLues = new Set<string>();
    const protoFeuille = Object.getPrototypeOf(classeur.getWorksheet("COMPTES")!) as Record<string, unknown>;
    demandes.length = 0;
    for (const nom of ["getRow", "getRows", "findRow", "eachRow", "getCell", "findCell", "getColumn", "getSheetValues"]) {
      const original = protoFeuille[nom] as (...a: unknown[]) => unknown;
      vi.spyOn(protoFeuille as Record<string, (...a: unknown[]) => unknown>, nom).mockImplementation(function (
        this: ExcelJS.Worksheet,
        ...a: unknown[]
      ) {
        feuillesLues.add(this.name);
        return original.apply(this, a);
      });
    }
    for (const nom of ["rowCount", "actualRowCount", "columnCount", "dimensions"]) {
      const d = Object.getOwnPropertyDescriptor(protoFeuille, nom);
      if (!d?.get) continue;
      const get = d.get;
      vi.spyOn(protoFeuille, nom as never, "get").mockImplementation(function (this: ExcelJS.Worksheet) {
        feuillesLues.add(this.name);
        return get.call(this);
      } as never);
    }

    const { lignes } = await lireGrandLivreDuClasseur(classeur);
    expect(lignes).toHaveLength(5);
    expect(demandes).toEqual(["COMPTES"]);
    expect(parcours).not.toHaveBeenCalled();
    expect(liste).not.toHaveBeenCalled();
    expect([...feuillesLues]).toEqual(["COMPTES"]);
  });

  test("espion, lecture complète depuis les octets : getWorksheet n'est appelé que pour COMPTES", async () => {
    const octets = await fabriquer();
    const espion = vi.spyOn(ExcelJS.Workbook.prototype, "getWorksheet");
    await lireGrandLivre(octets);
    expect(espion.mock.calls).toEqual([["COMPTES"]]);
  });
});

const ligne = (numero: number, compte: string, categorie: string, statut = "Passé"): LigneClasseur => ({
  numero,
  annee: 2019,
  mois: 1,
  compte,
  categorie,
  statut,
  montantCentimes: 100,
  sousCategorie: "",
  commentaire: "",
});

describe("proposerCorrespondance", () => {
  test("regroupe les variantes de casse, d'espaces et d'accents ; propose bien et nature ; tout est à décider", () => {
    const c = proposerCorrespondance(
      [
        ligne(27, "Compte Exemple A", "JM - chessy Charges"),
        ligne(28, "Compte Exemple A", "JM - Chessy  Charges"),
        ligne(29, "compte exemple a", "JM - Chessy Charges"),
        ligne(34, "Compte Exemple A", "JM - Chessy Charges"), // variante la plus fréquente : elle nomme la catégorie
        ligne(30, "Compte Exemple B", "MG - Rêve PASSIF Confort"),
        ligne(31, "Compte Exemple B", "Transfert interne"),
        ligne(32, "Compte Exemple B", ""),
        ligne(33, "Compte Exemple B", "XX - Inconnu ACTIF Placement", "Dans CB"),
      ],
      undefined,
      ["Chessy", "Rêve"],
    );
    expect(c.categories["JM - chessy Charges"]).toEqual({ decision: "a_decider", categorie: "JM - Chessy Charges", nature: "charge", bien: "Chessy" });
    expect(c.categories["JM - Chessy  Charges"]).toEqual(c.categories["JM - chessy Charges"]);
    expect(c.categories["JM - Chessy Charges"]).toEqual(c.categories["JM - chessy Charges"]);
    expect(c.categories["MG - Rêve PASSIF Confort"]).toEqual({ decision: "a_decider", categorie: "MG - Rêve PASSIF Confort", nature: "confort", bien: "Rêve" });
    expect(c.categories["Transfert interne"]).toEqual({ decision: "a_decider", categorie: "Transfert interne", nature: "transfert_interne", bien: null });
    expect(c.categories["XX - Inconnu ACTIF Placement"]).toEqual({ decision: "a_decider", categorie: "XX - Inconnu ACTIF Placement", nature: "divers", bien: null });
    expect(Object.keys(c.categories)).not.toContain("");
    expect(c.comptes).toEqual({
      "Compte Exemple A": { decision: "a_decider", libelle: "Compte Exemple A" },
      "compte exemple a": { decision: "a_decider", libelle: "Compte Exemple A" },
      "Compte Exemple B": { decision: "a_decider", libelle: "Compte Exemple B" },
    });
    expect(c.lignesDiverses).toEqual({ "33": "a_decider" });
  });

  test("natures reconnues d'après la fin de l'écriture", () => {
    const natures = ["Revenus", "Charges", "Travaux", "Bien", "PASSIF Vie", "PASSIF Confort", "Transfert interne", "Regul", "Divers", "Autre"];
    const c = proposerCorrespondance(natures.map((n, i) => ligne(27 + i, "Compte Exemple A", `JM - Chessy ${n}`)), undefined, ["Chessy"]);
    expect(natures.map((n) => c.categories[`JM - Chessy ${n}`]!.nature)).toEqual([
      "revenu",
      "charge",
      "travaux",
      "acquisition",
      "vie_courante",
      "confort",
      "transfert_interne",
      "regularisation",
      "divers",
      "divers",
    ]);
    // « Autre » n'est pas une nature : le reste n'est pas un bien connu.
    expect(c.categories["JM - Chessy Autre"]!.bien).toBeNull();
    expect(c.categories["JM - Chessy Charges"]!.bien).toBe("Chessy");
  });

  test("conserve telles quelles les entrées existantes ; une nouvelle variante reprend la proposition de son groupe", () => {
    const existante: TypeCorrespondance = {
      comptes: { "Compte Exemple A": { decision: "exclu" }, "Compte disparu": { decision: "a_decider" } },
      categories: { "JM - Chessy Charges": { decision: "valide", categorie: "Chessy charges", nature: "charge", bien: "Chessy" } },
      lignesDiverses: { "33": "importer" },
    };
    const c = proposerCorrespondance(
      [ligne(27, "Compte Exemple A", "JM - Chessy Charges"), ligne(28, "Compte Exemple A", "jm - chessy charges"), ligne(33, "Compte Exemple A", "", "OK")],
      existante,
      [],
    );
    expect(c.comptes["Compte Exemple A"]).toEqual({ decision: "exclu" });
    expect(c.comptes["Compte disparu"]).toEqual({ decision: "a_decider" });
    expect(c.categories["JM - Chessy Charges"]).toEqual({ decision: "valide", categorie: "Chessy charges", nature: "charge", bien: "Chessy" });
    expect(c.categories["jm - chessy charges"]).toEqual({ decision: "a_decider", categorie: "Chessy charges", nature: "charge", bien: "Chessy" });
    expect(c.lignesDiverses).toEqual({ "33": "importer" });
  });
});

describe("fichier de correspondance", () => {
  const exemple: TypeCorrespondance = {
    lignesDiverses: { "40": "ignorer", "33": "a_decider" },
    comptes: {
      "Compte Exemple B": { decision: "compte", type: "courant", titulaire: "commun", libelle: "Compte joint", banque: "Banque Exemple", closLe: "2022-06" },
      "Compte Exemple A": { decision: "exclu" },
    },
    categories: { "JM - Chessy Charges": { nature: "charge", decision: "valide", categorie: "Chessy charges", bien: "Chessy" } },
  };

  test("écrit avec indentation de 2 espaces et clés triées, relu à l'identique", () => {
    const texte = ecrireCorrespondance(exemple);
    expect(texte).toBe(
      [
        "{",
        '  "categories": {',
        '    "JM - Chessy Charges": {',
        '      "bien": "Chessy",',
        '      "categorie": "Chessy charges",',
        '      "decision": "valide",',
        '      "nature": "charge"',
        "    }",
        "  },",
        '  "comptes": {',
        '    "Compte Exemple A": {',
        '      "decision": "exclu"',
        "    },",
        '    "Compte Exemple B": {',
        '      "banque": "Banque Exemple",',
        '      "closLe": "2022-06",',
        '      "decision": "compte",',
        '      "libelle": "Compte joint",',
        '      "titulaire": "commun",',
        '      "type": "courant"',
        "    }",
        "  },",
        '  "lignesDiverses": {',
        '    "33": "a_decider",',
        '    "40": "ignorer"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(lireCorrespondance(texte)).toEqual(exemple);
  });

  test("refuse une clé inconnue, un compte incomplet, une nature inconnue, un mois de clôture mal écrit", () => {
    const invalides: unknown[] = [
      { ...exemple, autre: {} },
      { ...exemple, comptes: { X: { decision: "exclu", couleur: "bleu" } } },
      { ...exemple, comptes: { X: { decision: "compte", banque: "Banque Exemple" } } },
      { ...exemple, categories: { X: { decision: "valide", categorie: "C", nature: "inconnue", bien: null } } },
      { ...exemple, comptes: { X: { decision: "compte", banque: "B", libelle: "L", titulaire: "commun", type: "courant", closLe: "2022-13" } } },
      { ...exemple, lignesDiverses: { "33": "peut-être" } },
    ];
    for (const c of invalides) expect(Correspondance.safeParse(c).success).toBe(false);
    expect(() => lireCorrespondance("{ pas du json")).toThrow(ErreurClasseur);
    expect(() => lireCorrespondance(JSON.stringify(invalides[2]))).toThrow(ErreurClasseur);
  });

  test("section facultative « biens » (revue finale I-4) : type validé, relue, gardée telle quelle par la proposition", () => {
    const avecBiens: TypeCorrespondance = { ...exemple, biens: { Chessy: "residence_principale" } };
    expect(lireCorrespondance(ecrireCorrespondance(avecBiens))).toEqual(avecBiens);
    expect(Correspondance.safeParse({ ...exemple, biens: { Chessy: "chateau" } }).success).toBe(false);
    expect(proposerCorrespondance([], avecBiens).biens).toEqual({ Chessy: "residence_principale" });
    expect(proposerCorrespondance([], exemple)).not.toHaveProperty("biens");
  });
});
