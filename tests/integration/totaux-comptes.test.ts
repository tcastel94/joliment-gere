// Tests d'intégration des chiffres de l'écran « Comptes » (spec §6) : totaux des vues foyer, maison et locatif,
// transferts internes comptés nulle part, opérations à classer comptées sous « À classer », ligne « Non réparti »,
// filtre par bien, découpage des mensualités de crédit, solde du foyer, bornes du mois en heure de Paris.
// Jeu fabriqué : 3 comptes, des biens du référentiel (BCR, Chessy, Magny), 2 crédits ; libellés inventés.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { comptesNonCouverts } from "@/lib/comptes/couverture";
import { instantDuJour } from "@/lib/comptes/libelle";
import { chiffresDuMois, ecartsAcceptes, operationsDe, type ChiffresMois, type LigneCategorie, type Vue } from "@/lib/comptes/totaux";
import { db } from "@/lib/db";
import { bien, categorie, compteBancaire, credit, echeanceCredit, importFichier, operation } from "@/lib/db/schema";
import type { NATURES } from "@/lib/db/schema/comptes";

const FOYER: Vue = { type: "foyer" };
const MAISON: Vue = { type: "maison" };
const LOCATIF: Vue = { type: "locatif" };

let compteA: string;
let compteB: string;
let compteC: string;
let importA: string;
let importB: string;
let importC: string;
const biens: Record<string, string> = {};
const cats: Record<string, string> = {};
let credit1: string;
let credit2: string;

async function creerCategorie(nom: string, nature: (typeof NATURES)[number]): Promise<string> {
  await db.insert(categorie).values({ nom, nature }).onConflictDoNothing();
  return (await db.select().from(categorie).where(eq(categorie.nom, nom)))[0]!.id;
}

async function creerCompte(libelle: string, type: "courant" | "epargne" = "courant", closAt: Date | null = null): Promise<string> {
  const [c] = await db
    .insert(compteBancaire)
    .values({ banque: "Banque Exemple", libelle, titulaire: "commun", type, suiviDepuis: instantDuJour("2024-01-01"), closAt })
    .returning({ id: compteBancaire.id });
  return c!.id;
}

type Solde = { centimes: number; jour: string; type?: "comptable" | "disponible"; controle?: "ok" | "echec" | "ecart_accepte" | "non_controle"; ecart?: number };
async function creerImport(compteId: string, solde?: Solde): Promise<string> {
  const [i] = await db
    .insert(importFichier)
    .values({
      sha256: randomUUID(),
      type: "ofx",
      compteId,
      debutAt: instantDuJour("2025-03-01"),
      finAt: instantDuJour(solde?.jour ?? "2025-03-31"),
      lues: 0,
      importees: 0,
      dejaConnues: 0,
      ecartees: 0,
      soldeFinCentimes: solde?.centimes ?? null,
      soldeFinAt: solde ? instantDuJour(solde.jour) : null,
      typeSolde: solde ? (solde.type ?? "comptable") : null,
      controle: solde?.controle ?? "ok",
      ecartCentimes: solde?.ecart ?? null,
    })
    .returning({ id: importFichier.id });
  return i!.id;
}

async function creerCredit(libelle: string, bienId: string, etat: "valide" | "a_valider"): Promise<string> {
  const [c] = await db
    .insert(credit)
    .values({ libelle, bienId, banque: "Banque Exemple", capitalCentimes: 10_000_000, tauxPcm: 1350, dureeMois: 240, debutAt: instantDuJour("2020-01-01"), mensualiteCentimes: 100_000, assuranceCentimes: 10_000, etat })
    .returning({ id: credit.id });
  return c!.id;
}

async function echeance(creditId: string, jour: string, capital: number, interets: number, assurance: number) {
  await db.insert(echeanceCredit).values({ creditId, mois: instantDuJour(jour), capitalCentimes: capital, interetsCentimes: interets, assuranceCentimes: assurance, restantDuCentimes: 5_000_000, origine: "calcul" });
}

type Op = {
  compte?: string;
  /** Jour de Paris "AAAA-MM-JJ", ou instant exact. */
  quand?: string | Date;
  montant: number;
  cat?: string | null;
  bien?: string | null;
  credit?: string | null;
  etat?: "sur" | "a_classer";
  libelle?: string;
};
async function ajouter(o: Op): Promise<string> {
  const compteId = o.compte ?? compteA;
  const importId = compteId === compteA ? importA : compteId === compteB ? importB : importC;
  const libelle = o.libelle ?? "Opération inventée";
  const [r] = await db
    .insert(operation)
    .values({
      compteId,
      dateOperation: o.quand instanceof Date ? o.quand : instantDuJour(o.quand ?? "2025-03-15"),
      precisionDate: "jour",
      montantCentimes: o.montant,
      libelleOrigine: libelle,
      libelleNormalise: libelle.toUpperCase(),
      categorieId: o.cat ? cats[o.cat]! : null,
      bienId: o.bien ? biens[o.bien]! : null,
      creditId: o.credit ?? null,
      etat: o.etat ?? (o.cat ? "sur" : "a_classer"),
      source: "fichier",
      importId,
      empreinte: randomUUID(),
    })
    .returning({ id: operation.id });
  return r!.id;
}

/** Ligne d'une liste par nom (undefined si absente). */
const ligne = (lignes: LigneCategorie[], nom: string) => lignes.find((l) => l.nom === nom);
const noms = (lignes: LigneCategorie[]) => lignes.map((l) => l.nom).sort();

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(echeanceCredit);
  await db.delete(credit);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  for (const b of await db.select().from(bien)) biens[b.nom] = b.id;
  cats.salaire = await creerCategorie("T9 Salaire", "revenu");
  cats.courses = await creerCategorie("T9 Courses", "vie_courante");
  cats.loyer = await creerCategorie("T9 Loyer perçu", "revenu");
  cats.taxe = await creerCategorie("T9 Taxe foncière", "charge");
  cats.mensualite = await creerCategorie("T9 Mensualité", "charge");
  cats.frais = await creerCategorie("T9 Frais bancaires", "divers");
  cats.transfert = (await db.select().from(categorie).where(eq(categorie.nom, "Transfert interne")))[0]!.id;

  compteA = await creerCompte("Compte A");
  compteB = await creerCompte("Compte B");
  compteC = await creerCompte("Livret C", "epargne");
  importA = await creerImport(compteA);
  importB = await creerImport(compteB);
  importC = await creerImport(compteC);

  credit1 = await creerCredit("Prêt BCR", biens.BCR!, "valide");
  credit2 = await creerCredit("Prêt Chessy", biens.Chessy!, "valide");
  await echeance(credit1, "2025-03-01", 70_000, 25_000, 15_000);
  // Le crédit 2 n'a pas d'échéance en mars 2025, seulement en avril.
  await echeance(credit2, "2025-04-01", 30_000, 15_000, 5_000);

  // Mars 2025.
  await ajouter({ montant: 300_000, cat: "salaire" });
  await ajouter({ montant: -12_000, cat: "courses" });
  await ajouter({ montant: -3_000, cat: "courses" });
  await ajouter({ compte: compteB, montant: 80_000, cat: "loyer", bien: "Chessy" });
  await ajouter({ compte: compteB, montant: -110_000, cat: "mensualite", bien: "BCR", credit: credit1 });
  await ajouter({ compte: compteB, montant: -50_000, cat: "mensualite", bien: "Chessy", credit: credit2 });
  await ajouter({ montant: -20_000, cat: "taxe" });
  await ajouter({ montant: -700, cat: "frais" });
  // Transfert interne courant → livret : compté nulle part.
  await ajouter({ montant: -40_000, cat: "transfert" });
  await ajouter({ compte: compteC, montant: 40_000, cat: "transfert" });
  // À classer : une sans bien, une rattachée à Magny (locatif).
  await ajouter({ montant: -2_500, etat: "a_classer" });
  await ajouter({ compte: compteB, montant: -9_000, bien: "Magny", etat: "a_classer" });
  // Montant nul : compté nulle part.
  await ajouter({ montant: 0, cat: "salaire" });
  // 28 février 23:30 UTC = 1er mars 00:30 à Paris → mars.
  await ajouter({ quand: new Date("2025-02-28T23:30:00Z"), montant: -1_000, cat: "courses" });
  // 31 mars 22:30 UTC = 1er avril 00:30 à Paris (heure d'été) → avril.
  await ajouter({ quand: new Date("2025-03-31T22:30:00Z"), montant: -77_700, cat: "courses" });
});

describe("totaux par vue", () => {
  test("vue foyer : totaux, lignes, « Non réparti », « À classer », transfert interne ignoré", async () => {
    const c = await chiffresDuMois(FOYER, 2025, 3);
    expect(c.entreesCentimes).toBe(380_000);
    expect(c.sortiesCentimes).toBe(208_200);
    expect(c.resultatCentimes).toBe(171_800);
    expect(c.aClasser).toBe(2);
    expect(noms(c.entrees)).toEqual(["T9 Loyer perçu", "T9 Salaire"]);
    expect(ligne(c.entrees, "T9 Salaire")).toMatchObject({ categorieId: cats.salaire, totalCentimes: 300_000, nombre: 1 });
    expect(noms(c.sorties)).toEqual(["Non réparti", "T9 Courses", "T9 Frais bancaires", "T9 Mensualité", "À classer"].sort());
    expect(ligne(c.sorties, "T9 Courses")).toMatchObject({ totalCentimes: 16_000, nombre: 3 });
    expect(ligne(c.sorties, "T9 Mensualité")).toMatchObject({ totalCentimes: 160_000, nombre: 2 });
    expect(ligne(c.sorties, "Non réparti")).toMatchObject({ categorieId: null, totalCentimes: 20_000, nombre: 1 });
    expect(ligne(c.sorties, "À classer")).toMatchObject({ categorieId: null, totalCentimes: 11_500, nombre: 2 });
    expect(ligne(c.sorties, "T9 Frais bancaires")).toMatchObject({ totalCentimes: 700, nombre: 1 });
    // Les totaux sont la somme des lignes.
    const somme = (l: LigneCategorie[]) => l.reduce((s, x) => s + x.totalCentimes, 0);
    expect(somme(c.entrees)).toBe(c.entreesCentimes);
    expect(somme(c.sorties)).toBe(c.sortiesCentimes);
  });

  test("vue maison : résidence principale + sans bien de nature vie courante / confort / revenu", async () => {
    const c = await chiffresDuMois(MAISON, 2025, 3);
    expect(c).toMatchObject({ entreesCentimes: 300_000, sortiesCentimes: 126_000, resultatCentimes: 174_000, aClasser: 0, solde: null });
    expect(noms(c.entrees)).toEqual(["T9 Salaire"]);
    expect(noms(c.sorties)).toEqual(["T9 Courses", "T9 Mensualité"]);
    expect(ligne(c.sorties, "T9 Mensualité")).toMatchObject({ totalCentimes: 110_000, nombre: 1 });
  });

  test("vue locatif : biens locatifs, à classer rattachées à un bien, filtre par bien", async () => {
    const tous = await chiffresDuMois(LOCATIF, 2025, 3);
    expect(tous).toMatchObject({ entreesCentimes: 80_000, sortiesCentimes: 59_000, resultatCentimes: 21_000, aClasser: 1, solde: null });
    expect(noms(tous.sorties)).toEqual(["T9 Mensualité", "À classer"].sort());
    expect(ligne(tous.sorties, "À classer")).toMatchObject({ totalCentimes: 9_000, nombre: 1 });

    const chessy = await chiffresDuMois({ type: "locatif", bienId: biens.Chessy }, 2025, 3);
    expect(chessy).toMatchObject({ entreesCentimes: 80_000, sortiesCentimes: 50_000, aClasser: 0 });
    const magny = await chiffresDuMois({ type: "locatif", bienId: biens.Magny }, 2025, 3);
    expect(magny).toMatchObject({ entreesCentimes: 0, sortiesCentimes: 9_000, aClasser: 1, entrees: [] });
    // Le filtre ne sort jamais de la vue locatif : BCR (résidence principale) ne donne rien.
    const bcr = await chiffresDuMois({ type: "locatif", bienId: biens.BCR }, 2025, 3);
    expect(bcr).toMatchObject({ entreesCentimes: 0, sortiesCentimes: 0, entrees: [], sorties: [] });
  });

  test("« Non réparti » jamais dans les vues maison et locatif", async () => {
    for (const vue of [MAISON, LOCATIF]) {
      const c = await chiffresDuMois(vue, 2025, 3);
      expect([...c.entrees, ...c.sorties].map((l) => l.nom)).not.toContain("Non réparti");
    }
  });

  test("un transfert interne ne change ni les entrées ni les sorties", async () => {
    const avant = await chiffresDuMois(FOYER, 2025, 3);
    await ajouter({ montant: -123_400, cat: "transfert" });
    await ajouter({ compte: compteC, montant: 123_400, cat: "transfert" });
    const apres = await chiffresDuMois(FOYER, 2025, 3);
    expect(apres).toEqual(avant);
  });

  test("une opération à classer change le total et apparaît sous « À classer »", async () => {
    const avant = await chiffresDuMois(FOYER, 2025, 3);
    // À classer, même si une catégorie (ici de transfert interne) lui a été proposée : elle compte.
    await ajouter({ montant: 5_000, cat: "transfert", etat: "a_classer" });
    const apres = await chiffresDuMois(FOYER, 2025, 3);
    expect(apres.entreesCentimes).toBe(avant.entreesCentimes + 5_000);
    expect(apres.aClasser).toBe(3);
    expect(ligne(apres.entrees, "À classer")).toMatchObject({ categorieId: null, totalCentimes: 5_000, nombre: 1 });
  });

  test("natures épargne, régularisation, divers sans bien : sous leur catégorie en vue foyer", async () => {
    await creerCategorie("T9 Placement", "epargne");
    cats.placement = (await db.select().from(categorie).where(eq(categorie.nom, "T9 Placement")))[0]!.id;
    await ajouter({ montant: -6_000, cat: "placement" });
    const c = await chiffresDuMois(FOYER, 2025, 3);
    expect(ligne(c.sorties, "T9 Placement")).toMatchObject({ totalCentimes: 6_000, nombre: 1 });
    expect(ligne(c.sorties, "Non réparti")).toMatchObject({ totalCentimes: 20_000 });
  });

  test("« À classer (N) » : compte global, tous mois et toutes vues confondus (mineur 1)", async () => {
    // Mars : 2 à classer ; un autre mois et une opération à montant nul (jamais proposée au classement) s'y ajoutent.
    await ajouter({ quand: "2025-06-10", montant: -4_000, etat: "a_classer" });
    await ajouter({ quand: "2024-11-10", compte: compteB, montant: 1_000, bien: "Magny", etat: "a_classer" });
    await ajouter({ montant: 0, etat: "a_classer" });
    for (const vue of [FOYER, MAISON, LOCATIF]) {
      for (const [annee, mois] of [[2025, 3], [2025, 6], [2023, 1]] as const) {
        expect((await chiffresDuMois(vue, annee, mois)).aClasserTotal).toBe(4);
      }
    }
    // Le nombre du mois et de la vue, lui, ne change pas.
    expect((await chiffresDuMois(FOYER, 2025, 3)).aClasser).toBe(2);
    expect((await chiffresDuMois(MAISON, 2025, 3)).aClasser).toBe(0);
  });

  test("mois sans opération : tout à zéro", async () => {
    const c = await chiffresDuMois(FOYER, 2025, 6);
    expect(c).toMatchObject({ entreesCentimes: 0, sortiesCentimes: 0, resultatCentimes: 0, entrees: [], sorties: [], aClasser: 0 });
  });

  test("bornes du mois en heure de Paris", async () => {
    const avril = await chiffresDuMois(FOYER, 2025, 4);
    expect(avril.sortiesCentimes).toBe(77_700);
  });

  test("mois invalide refusé", async () => {
    await expect(chiffresDuMois(FOYER, 2025, 13)).rejects.toThrow();
    await expect(chiffresDuMois(FOYER, 2025, 0)).rejects.toThrow();
  });

  test("« incomplet » = comptes non couverts sur le mois", async () => {
    const c = await chiffresDuMois(FOYER, 2025, 2);
    expect(c.incomplet).toEqual(await comptesNonCouverts(instantDuJour("2025-02-01"), instantDuJour("2025-03-01")));
    expect(c.incomplet).toEqual(["Compte A", "Compte B", "Livret C"]);
  });
});

describe("découpage des mensualités", () => {
  const decoupage = (c: ChiffresMois, nom: string) => ligne(c.sorties, nom)?.decoupage;

  test("présent pour un crédit valide avec échéance ce mois-là", async () => {
    const maison = await chiffresDuMois(MAISON, 2025, 3);
    expect(decoupage(maison, "T9 Mensualité")).toEqual({ capitalCentimes: 70_000, interetsCentimes: 25_000, assuranceCentimes: 15_000 });
    // Le découpage ne retire rien du total.
    expect(ligne(maison.sorties, "T9 Mensualité")!.totalCentimes).toBe(110_000);
  });

  test("absent si un crédit de la ligne n'a pas d'échéance ce mois-là", async () => {
    expect(decoupage(await chiffresDuMois(LOCATIF, 2025, 3), "T9 Mensualité")).toBeUndefined();
    expect(decoupage(await chiffresDuMois(FOYER, 2025, 3), "T9 Mensualité")).toBeUndefined();
  });

  test("absent si le crédit n'est pas validé ; somme des crédits distincts sinon", async () => {
    await echeance(credit2, "2025-03-01", 31_000, 14_000, 5_000);
    await db.update(credit).set({ etat: "a_valider" }).where(eq(credit.id, credit2));
    expect(decoupage(await chiffresDuMois(LOCATIF, 2025, 3), "T9 Mensualité")).toBeUndefined();
    expect(decoupage(await chiffresDuMois(FOYER, 2025, 3), "T9 Mensualité")).toBeUndefined();

    await db.update(credit).set({ etat: "valide" }).where(eq(credit.id, credit2));
    expect(decoupage(await chiffresDuMois(LOCATIF, 2025, 3), "T9 Mensualité")).toEqual({ capitalCentimes: 31_000, interetsCentimes: 14_000, assuranceCentimes: 5_000 });
    // Deux opérations du même crédit (mensualité payée en deux fois, même total) : son échéance n'est comptée qu'une fois.
    await db.update(operation).set({ montantCentimes: -30_000 }).where(eq(operation.creditId, credit2));
    await ajouter({ compte: compteB, montant: -20_000, cat: "mensualite", bien: "Chessy", credit: credit2 });
    expect(decoupage(await chiffresDuMois(FOYER, 2025, 3), "T9 Mensualité")).toEqual({ capitalCentimes: 101_000, interetsCentimes: 39_000, assuranceCentimes: 20_000 });
  });

  test("absent si l'échéance ne fait pas le total des opérations du crédit dans le mois (mineur 3)", async () => {
    // Une opération de plus sur le crédit 1 : 110 000 + 1 ≠ 70 000 + 25 000 + 15 000, que cette opération soit sur la
    // même ligne ou ailleurs (autre catégorie) : c'est le total du crédit dans le mois qui compte.
    for (const cat of ["mensualite", "frais"]) {
      const extra = await ajouter({ compte: compteB, montant: -1, cat, bien: "BCR", credit: credit1 });
      expect(decoupage(await chiffresDuMois(MAISON, 2025, 3), "T9 Mensualité")).toBeUndefined();
      expect(decoupage(await chiffresDuMois(FOYER, 2025, 3), "T9 Mensualité")).toBeUndefined();
      await db.delete(operation).where(eq(operation.id, extra));
    }
    expect(decoupage(await chiffresDuMois(MAISON, 2025, 3), "T9 Mensualité")).toBeDefined();

    // Mensualité moins chère que l'échéance (assurance prélevée ailleurs, sans crédit) : pas de découpage.
    await db.update(operation).set({ montantCentimes: -95_000 }).where(eq(operation.creditId, credit1));
    expect(decoupage(await chiffresDuMois(MAISON, 2025, 3), "T9 Mensualité")).toBeUndefined();

    // Mensualité partagée entre deux catégories : le total du crédit dans le mois est juste, mais aucune ligne ne
    // porte toute l'échéance : pas de découpage, ni sur l'une ni sur l'autre.
    await ajouter({ compte: compteB, montant: -15_000, cat: "frais", bien: "BCR", credit: credit1 });
    const maison = await chiffresDuMois(MAISON, 2025, 3);
    expect(decoupage(maison, "T9 Mensualité")).toBeUndefined();
    const foyer = await chiffresDuMois(FOYER, 2025, 3);
    expect(decoupage(foyer, "T9 Frais bancaires")).toBeUndefined();
  });

  test("jamais sur une ligne d'entrées (mineur 3)", async () => {
    // Remboursement reçu, rattaché au crédit 1, du montant de l'échéance : pas de découpage côté entrées.
    await db.delete(operation).where(eq(operation.creditId, credit1));
    await ajouter({ compte: compteB, montant: 110_000, cat: "mensualite", bien: "BCR", credit: credit1 });
    const maison = await chiffresDuMois(MAISON, 2025, 3);
    expect(ligne(maison.entrees, "T9 Mensualité")).toMatchObject({ totalCentimes: 110_000 });
    expect(ligne(maison.entrees, "T9 Mensualité")!.decoupage).toBeUndefined();
  });

  test("absent d'une ligne sans crédit", async () => {
    const c = await chiffresDuMois(FOYER, 2025, 3);
    expect(decoupage(c, "T9 Courses")).toBeUndefined();
  });
});

describe("solde du foyer", () => {
  test("null hors vue foyer et tant qu'aucun compte n'a de solde ; un solde seulement disponible compte", async () => {
    expect((await chiffresDuMois(MAISON, 2025, 3)).solde).toBeNull();
    expect((await chiffresDuMois(LOCATIF, 2025, 3)).solde).toBeNull();
    // Aucun solde connu.
    expect((await chiffresDuMois(FOYER, 2025, 3)).solde).toBeNull();
    await creerImport(compteA, { centimes: 150_000, jour: "2025-03-31" });
    await creerImport(compteB, { centimes: 50_000, jour: "2025-03-28", type: "disponible" });
    await creerImport(compteC, { centimes: 400_000, jour: "2025-03-30" });
    // Le compte B n'a qu'un solde disponible : c'est le solde de fin de son dernier relevé, il compte.
    expect((await chiffresDuMois(FOYER, 2025, 3)).solde).toEqual({ centimes: 600_000, du: instantDuJour("2025-03-28"), au: instantDuJour("2025-03-31"), sansReleve: [] });
    expect((await chiffresDuMois(MAISON, 2025, 3)).solde).toBeNull();
  });

  test("somme des derniers soldes ; dates de la plus ancienne à la plus récente ; échecs et comptes clos ignorés", async () => {
    await creerImport(compteA, { centimes: 999, jour: "2025-01-31" });
    await creerImport(compteA, { centimes: 150_000, jour: "2025-03-31" });
    await creerImport(compteA, { centimes: 5, jour: "2025-04-30", controle: "echec" });
    await creerImport(compteB, { centimes: -50_000, jour: "2025-03-28" });
    await creerImport(compteC, { centimes: 400_000, jour: "2025-03-30" });
    await creerCompte("Ancien clos", "courant", instantDuJour("2024-07-01"));
    const c = await chiffresDuMois(FOYER, 2025, 3);
    expect(c.solde).toEqual({ centimes: 500_000, du: instantDuJour("2025-03-28"), au: instantDuJour("2025-03-31"), sansReleve: [] });
    // Indépendant du mois demandé.
    expect((await chiffresDuMois(FOYER, 2024, 1)).solde).toEqual(c.solde);
  });

  test("le dernier relevé fait foi, qu'il donne un solde comptable ou disponible", async () => {
    await creerImport(compteA, { centimes: 150_000, jour: "2025-03-31" });
    await creerImport(compteA, { centimes: 140_000, jour: "2025-04-15", type: "disponible" });
    await creerImport(compteB, { centimes: 10_000, jour: "2025-04-10" });
    await creerImport(compteC, { centimes: 20_000, jour: "2025-04-12" });
    expect((await chiffresDuMois(FOYER, 2025, 4)).solde).toEqual({ centimes: 170_000, du: instantDuJour("2025-04-10"), au: instantDuJour("2025-04-15"), sansReleve: [] });
  });

  test("tous les soldes du même jour : une seule date (mineur 2)", async () => {
    await creerImport(compteA, { centimes: 1_000, jour: "2025-03-31" });
    await creerImport(compteB, { centimes: 2_000, jour: "2025-03-31" });
    await creerImport(compteC, { centimes: 3_000, jour: "2025-03-31" });
    expect((await chiffresDuMois(FOYER, 2025, 3)).solde).toEqual({ centimes: 6_000, du: instantDuJour("2025-03-31"), au: instantDuJour("2025-03-31"), sansReleve: [] });
  });

  test("un compte ouvert sans relevé : solde des autres, et le compte nommé à part", async () => {
    await creerImport(compteA, { centimes: 150_000, jour: "2025-03-31" });
    await creerImport(compteC, { centimes: 400_000, jour: "2025-03-30" });
    // Un import sans solde ne compte pas comme un solde connu.
    await creerImport(compteB);
    expect((await chiffresDuMois(FOYER, 2025, 3)).solde).toEqual({ centimes: 550_000, du: instantDuJour("2025-03-30"), au: instantDuJour("2025-03-31"), sansReleve: ["Compte B"] });
  });
});

describe("écarts de solde acceptés", () => {
  test("un par compte dont le dernier relevé est un écart accepté ; disparaît après un relevé contrôlé", async () => {
    expect(await ecartsAcceptes()).toEqual([]);
    await creerImport(compteA, { centimes: 150_000, jour: "2025-03-31" });
    const accepte = await creerImport(compteA, { centimes: 160_000, jour: "2025-04-30", controle: "ecart_accepte", ecart: -1_234 });
    await creerImport(compteB, { centimes: 1_000, jour: "2025-04-30", controle: "ecart_accepte", ecart: 500 });
    // Un échec ultérieur ne change rien.
    await creerImport(compteB, { centimes: 2_000, jour: "2025-05-31", controle: "echec", ecart: 77 });
    const ecarts = await ecartsAcceptes();
    expect(ecarts).toEqual([
      { compte: "Compte A", accepteLe: (await db.select().from(importFichier).where(eq(importFichier.id, accepte)))[0]!.creeAt, ecartCentimes: -1_234 },
      { compte: "Compte B", accepteLe: expect.any(Date), ecartCentimes: 500 },
    ]);
    // Un relevé contrôlé plus récent du compte A efface sa ligne.
    await creerImport(compteA, { centimes: 170_000, jour: "2025-05-31" });
    expect((await ecartsAcceptes()).map((e) => e.compte)).toEqual(["Compte B"]);
  });

  test("un relevé suivant non contrôlé (solde disponible ou absent) ne l'efface pas", async () => {
    // Compte B : écart accepté, puis deux relevés qui ne passent pas de contrôle (ni un échec).
    await creerImport(compteB, { centimes: 1_000, jour: "2025-04-30", controle: "ecart_accepte", ecart: 500 });
    await creerImport(compteB, { centimes: 2_000, jour: "2025-05-31", controle: "echec", ecart: 77 });
    await creerImport(compteB, { centimes: 3_000, jour: "2025-06-30", type: "disponible", controle: "non_controle" });
    const sansSolde = await creerImport(compteB, { centimes: 0, jour: "2025-07-31", controle: "non_controle" });
    await db.update(importFichier).set({ soldeFinCentimes: null, soldeFinAt: null, typeSolde: null }).where(eq(importFichier.id, sansSolde));
    expect(await ecartsAcceptes()).toEqual([{ compte: "Compte B", accepteLe: expect.any(Date), ecartCentimes: 500 }]);
  });

  test("un compte clos n'est pas signalé", async () => {
    const ferme = await creerCompte("Compte fermé T9", "courant", instantDuJour("2024-06-01"));
    await creerImport(ferme, { centimes: 1_000, jour: "2024-05-31", controle: "ecart_accepte", ecart: 42 });
    expect((await ecartsAcceptes()).map((e) => e.compte)).not.toContain("Compte fermé T9");
  });
});

describe("opérations d'une ligne", () => {
  test("par catégorie, triées par date puis id, avec compte, catégorie et bien", async () => {
    const ops = await operationsDe(FOYER, 2025, 3, "sortie", cats.courses!);
    expect(ops).toHaveLength(3);
    // Le 1er mars (00:30 à Paris) d'abord, puis les deux du 15 mars, départagées par leur id.
    expect(ops.slice(1).map((o) => o.montantCentimes).sort()).toEqual([-12_000, -3_000].sort());
    expect(ops[0]).toMatchObject({ montantCentimes: -1_000, compte: "Compte A", categorie: "T9 Courses", bien: null, etat: "sur", precisionDate: "jour", libelle: "Opération inventée" });
    const dates = ops.map((o) => o.date.getTime());
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
    const memeJour = ops.slice(1);
    expect(memeJour.map((o) => o.id)).toEqual(memeJour.map((o) => o.id).sort());
  });

  test("« À classer » (categorieId null) et « Non réparti »", async () => {
    const aClasser = await operationsDe(FOYER, 2025, 3, "sortie", null);
    expect(aClasser.map((o) => o.montantCentimes).sort()).toEqual([-2_500, -9_000].sort());
    expect(aClasser.find((o) => o.montantCentimes === -9_000)).toMatchObject({ bien: "Magny", etat: "a_classer", categorie: null });
    const nonReparti = await operationsDe(FOYER, 2025, 3, "sortie", null, "non_reparti");
    expect(nonReparti).toHaveLength(1);
    expect(nonReparti[0]).toMatchObject({ montantCentimes: -20_000, categorie: "T9 Taxe foncière", bien: null });
    expect(await operationsDe(MAISON, 2025, 3, "sortie", null, "non_reparti")).toEqual([]);
    expect(await operationsDe(LOCATIF, 2025, 3, "sortie", null)).toHaveLength(1);
  });

  test("le sens et la vue filtrent ; le nombre de la ligne égale le nombre d'opérations", async () => {
    expect(await operationsDe(FOYER, 2025, 3, "entree", cats.courses!)).toEqual([]);
    const c = await chiffresDuMois(LOCATIF, 2025, 3);
    const mensualites = await operationsDe(LOCATIF, 2025, 3, "sortie", cats.mensualite!);
    expect(mensualites).toHaveLength(ligne(c.sorties, "T9 Mensualité")!.nombre);
    expect(mensualites[0]).toMatchObject({ bien: "Chessy", montantCentimes: -50_000 });
    // Transfert interne : jamais listé.
    expect(await operationsDe(FOYER, 2025, 3, "sortie", cats.transfert!)).toEqual([]);
    expect(await operationsDe(FOYER, 2025, 3, "entree", cats.transfert!)).toEqual([]);
  });
});
