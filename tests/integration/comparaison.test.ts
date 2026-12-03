// Tests d'intégration de la comparaison année par année (spec Bloc 2 §10, « Année par année ») : années de la première
// opération à l'année en cours, totaux égaux aux sommes du jeu, écart avec l'année d'avant, années incomplètes
// (Review Focus 5 : compte non couvert → libellé, écart null pour l'année et la suivante), lignes par catégorie
// (« À classer », « Non réparti », zéros, tri, catégorie homonyme d'une ligne spéciale), couverture des mois écoulés de
// l'année en cours, mêmes règles de vue que l'écran Comptes (somme des douze mois de
// `chiffresDuMois` = chiffres de l'année), base vide.
// Jeu fabriqué de 2019 à 2026, « maintenant » fixé au 15 juin 2026 : 2 comptes « Banque Exemple », libellés inventés, biens du référentiel.
import { randomUUID } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { comparaisonAnnuelle, type Comparaison } from "@/lib/comptes/comparaison";
import { instantDuJour } from "@/lib/comptes/libelle";
import { chiffresDuMois, type Vue } from "@/lib/comptes/totaux";
import { db } from "@/lib/db";
import { bien, categorie, compteBancaire, credit, echeanceCredit, importFichier, operation } from "@/lib/db/schema";
import { ZONE_PARIS } from "@/lib/dates";
import type { NATURES } from "@/lib/db/schema/comptes";

type TypeVue = "foyer" | "maison" | "locatif";
const VUES: Record<TypeVue, Vue> = { foyer: { type: "foyer" }, maison: { type: "maison" }, locatif: { type: "locatif" } };
// « Maintenant » fixé (paramètre de `comparaisonAnnuelle`) : les tests ne dépendent pas de la date du jour. Toutes les
// périodes vérifiées sont passées, si bien que le `now()` SQL de la couverture ne change rien.
const COURANTE = 2026;
const MAINTENANT = instantDuJour("2026-06-15");
const ANNEES = Array.from({ length: COURANTE - 2019 + 1 }, (_, i) => 2019 + i);

/** Opération du jeu, avec les vues où elle doit compter (vide : nulle part). */
type Op = {
  quand: string | Date;
  montant: number;
  cat: string | null;
  bien?: string;
  compte?: "A" | "B";
  etat?: "sur" | "a_classer";
  vues: TypeVue[];
};

const JEU: Op[] = [];
for (let a = 2019; a <= 2025; a++) {
  JEU.push(
    { quand: `${a}-03-01`, montant: 200_000 + (a - 2019) * 10_000, cat: "salaire", vues: ["foyer", "maison"] },
    { quand: `${a}-05-01`, montant: -50_000, cat: "courses", vues: ["foyer", "maison"] },
    { quand: `${a}-06-01`, montant: 30_000, cat: "loyer", bien: "Chessy", vues: ["foyer", "locatif"] },
    // Transfert interne : compté nulle part.
    { quand: `${a}-07-01`, montant: -40_000, cat: "transfert", vues: [] },
    { quand: `${a}-07-01`, montant: 40_000, cat: "transfert", vues: [] },
  );
}
JEU.push(
  // Taxe sans bien : « Non réparti » en vue foyer, absente des autres vues.
  { quand: "2022-10-01", montant: -10_000, cat: "taxe", vues: ["foyer"] },
  // 31/12/2021 23:30 UTC = 1er janvier 2022 00:30 à Paris → janvier 2022.
  { quand: new Date("2021-12-31T23:30:00Z"), montant: -1_000, cat: "courses", vues: ["foyer", "maison"] },
  // Mensualité de la résidence principale : maison.
  { quand: "2023-04-01", montant: -80_000, cat: "mensualite", bien: "BCR", vues: ["foyer", "maison"] },
  // À classer sans bien : foyer seulement, sous « À classer ».
  { quand: "2024-09-10", montant: -2_000, cat: null, compte: "B", etat: "a_classer", vues: ["foyer"] },
  { quand: "2025-08-01", montant: -20_000, cat: "loisirs", vues: ["foyer", "maison"] },
  // Année en cours : de gros loisirs, qui ne doivent pas décider du tri (année en cours = incomplète).
  { quand: `${COURANTE}-01-15`, montant: 1_000, cat: "salaire", vues: ["foyer", "maison"] },
  { quand: `${COURANTE}-02-01`, montant: -900_000, cat: "loisirs", vues: ["foyer", "maison"] },
);

const cats: Record<string, string> = {};
const biens: Record<string, string> = {};
const comptes: Record<"A" | "B", string> = { A: "", B: "" };

async function creerCategorie(nom: string, nature: (typeof NATURES)[number]): Promise<string> {
  await db.insert(categorie).values({ nom, nature }).onConflictDoNothing();
  return (await db.select().from(categorie).where(eq(categorie.nom, nom)))[0]!.id;
}

async function creerCompte(libelle: string, suiviDepuis: string): Promise<string> {
  const [c] = await db
    .insert(compteBancaire)
    .values({ banque: "Banque Exemple", libelle, titulaire: "commun", type: "courant", suiviDepuis: instantDuJour(suiviDepuis) })
    .returning({ id: compteBancaire.id });
  return c!.id;
}

async function creerImport(type: "ofx" | "classeur", compteId: string | null, debut: string, fin: string): Promise<string> {
  const [i] = await db
    .insert(importFichier)
    .values({
      sha256: randomUUID(),
      type,
      compteId,
      debutAt: instantDuJour(debut),
      finAt: instantDuJour(fin),
      lues: 0,
      importees: 0,
      dejaConnues: 0,
      ecartees: 0,
      controle: type === "classeur" ? "non_controle" : "ok",
    })
    .returning({ id: importFichier.id });
  return i!.id;
}

/** Totaux attendus d'une vue pour une année, calculés depuis le jeu. */
function attendu(vue: TypeVue, annee: number) {
  const ops = JEU.filter((o) => o.vues.includes(vue) && new TZDate(quand(o), ZONE_PARIS).getFullYear() === annee);
  const entrees = ops.filter((o) => o.montant > 0).reduce((s, o) => s + o.montant, 0);
  const sorties = ops.filter((o) => o.montant < 0).reduce((s, o) => s - o.montant, 0);
  return { entreesCentimes: entrees, sortiesCentimes: sorties, resultatCentimes: entrees - sorties };
}
const quand = (o: Op) => (o.quand instanceof Date ? o.quand : instantDuJour(o.quand));
const ligne = (c: Comparaison, nom: string, sens: "entree" | "sortie") => c.parCategorie.find((l) => l.nom === nom && l.sens === sens);

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(echeanceCredit);
  await db.delete(credit);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  for (const b of await db.select().from(bien)) biens[b.nom] = b.id;
  cats.salaire = await creerCategorie("T12 Salaire", "revenu");
  cats.courses = await creerCategorie("T12 Courses", "vie_courante");
  cats.loyer = await creerCategorie("T12 Loyer perçu", "revenu");
  cats.taxe = await creerCategorie("T12 Taxe foncière", "charge");
  cats.mensualite = await creerCategorie("T12 Mensualité", "charge");
  cats.loisirs = await creerCategorie("T12 Loisirs", "confort");
  cats.transfert = (await db.select().from(categorie).where(eq(categorie.nom, "Transfert interne")))[0]!.id;

  // Compte A : classeur de mars 2019 à décembre 2023, puis relevés 2024-2026 → toutes les années passées complètes.
  // Compte B : suivi depuis 2024, relevés de 2025-2026 seulement → 2024 incomplète pour lui.
  comptes.A = await creerCompte("Compte A", "2019-03-01");
  comptes.B = await creerCompte("Compte B", "2024-01-01");
  const classeur = await creerImport("classeur", null, "2019-03-01", "2023-12-31");
  const imports = {
    A: await creerImport("ofx", comptes.A, "2024-01-01", "2026-12-31"),
    B: await creerImport("ofx", comptes.B, "2025-01-01", "2026-12-31"),
  };

  for (const o of JEU) {
    const instant = quand(o);
    const duClasseur = instant < instantDuJour("2024-01-01");
    await db.insert(operation).values({
      compteId: comptes[o.compte ?? "A"],
      dateOperation: instant,
      precisionDate: duClasseur ? "mois" : "jour",
      montantCentimes: o.montant,
      libelleOrigine: "Opération inventée",
      libelleNormalise: "OPERATION INVENTEE",
      categorieId: o.cat ? cats[o.cat]! : null,
      bienId: o.bien ? biens[o.bien]! : null,
      etat: o.etat ?? "sur",
      source: duClasseur ? "classeur" : "fichier",
      importId: duClasseur ? classeur : imports[o.compte ?? "A"],
      empreinte: randomUUID(),
    });
  }
});

describe("comparaison annuelle", () => {
  test("années de 2019 à l'année en cours, les mêmes dans chaque vue", async () => {
    for (const vue of Object.values(VUES)) {
      expect((await comparaisonAnnuelle(vue, MAINTENANT)).annees).toEqual(ANNEES);
    }
    expect(ANNEES).toHaveLength(COURANTE - 2018);
  });

  test("totaux de chaque année égaux aux sommes du jeu, dans chaque vue", async () => {
    for (const [nom, vue] of Object.entries(VUES) as [TypeVue, Vue][]) {
      const c = await comparaisonAnnuelle(vue, MAINTENANT);
      for (const a of ANNEES) {
        expect(c.totaux[a], `${nom} ${a}`).toMatchObject(attendu(nom, a));
      }
    }
  });

  test("Review Focus 5 : année non couverte → incomplète avec le libellé ; écart null pour elle et la suivante", async () => {
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    expect(c.incompletes).toEqual({ 2024: ["Compte B"], [COURANTE]: [] });
    const r = (a: number) => attendu("foyer", a).resultatCentimes;
    expect(c.totaux[2019]!.ecartResultatCentimes).toBeNull();
    for (const a of [2020, 2021, 2022, 2023]) expect(c.totaux[a]!.ecartResultatCentimes, String(a)).toBe(r(a) - r(a - 1));
    expect(c.totaux[2024]!.ecartResultatCentimes).toBeNull();
    expect(c.totaux[2025]!.ecartResultatCentimes).toBeNull();
    // L'année en cours n'est jamais comparée.
    expect(c.totaux[COURANTE]!.ecartResultatCentimes).toBeNull();
  });

  test("une fois 2024 couverte, plus rien d'incomplet hors l'année en cours ; 2024 et 2025 comparées", async () => {
    await creerImport("ofx", comptes.B, "2024-01-01", "2024-12-31");
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    expect(c.incompletes).toEqual({ [COURANTE]: [] });
    const r = (a: number) => attendu("foyer", a).resultatCentimes;
    expect(c.totaux[2024]!.ecartResultatCentimes).toBe(r(2024) - r(2023));
    expect(c.totaux[2025]!.ecartResultatCentimes).toBe(r(2025) - r(2024));
  });

  test("mêmes règles que l'écran Comptes : somme des douze mois de `chiffresDuMois` = chiffres de l'année", async () => {
    for (const [nom, vue] of Object.entries(VUES) as [TypeVue, Vue][]) {
      const c = await comparaisonAnnuelle(vue, MAINTENANT);
      for (const annee of [2022, 2024]) {
        let entrees = 0;
        let sorties = 0;
        const parLigne = new Map<string, number>();
        for (let m = 1; m <= 12; m++) {
          const mois = await chiffresDuMois(vue, annee, m);
          entrees += mois.entreesCentimes;
          sorties += mois.sortiesCentimes;
          expect(c.parMois[m - 1]!.parAnnee[annee], `${nom} ${annee}-${m}`).toEqual({
            entreesCentimes: mois.entreesCentimes,
            sortiesCentimes: mois.sortiesCentimes,
            resultatCentimes: mois.resultatCentimes,
          });
          for (const [sens, lignes] of [["entree", mois.entrees], ["sortie", mois.sorties]] as const) {
            for (const l of lignes) parLigne.set(`${sens}|${l.nom}`, (parLigne.get(`${sens}|${l.nom}`) ?? 0) + l.totalCentimes);
          }
        }
        expect(c.totaux[annee], `${nom} ${annee}`).toMatchObject({ entreesCentimes: entrees, sortiesCentimes: sorties, resultatCentimes: entrees - sorties });
        const lignesAnnee = new Map(c.parCategorie.filter((l) => l.parAnnee[annee]! > 0).map((l) => [`${l.sens}|${l.nom}`, l.parAnnee[annee]!]));
        expect(lignesAnnee, `${nom} ${annee}`).toEqual(parLigne);
      }
    }
  });

  test("par mois : douze lignes, bornes en heure de Paris", async () => {
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    expect(c.parMois.map((m) => m.mois)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // La course du 1er janvier 2022 00:30 (Paris) tombe en janvier 2022, pas en décembre 2021.
    expect(c.parMois[0]!.parAnnee[2022]).toEqual({ entreesCentimes: 0, sortiesCentimes: 1_000, resultatCentimes: -1_000 });
    expect(c.parMois[11]!.parAnnee[2021]).toEqual({ entreesCentimes: 0, sortiesCentimes: 0, resultatCentimes: 0 });
    // Transferts internes (juillet) : nulle part.
    expect(c.parMois[6]!.parAnnee[2023]).toEqual({ entreesCentimes: 0, sortiesCentimes: 0, resultatCentimes: 0 });
  });

  test("par catégorie : « À classer », « Non réparti » (foyer), zéros pour les années manquantes, pas de transfert", async () => {
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    expect(ligne(c, "T12 Salaire", "entree")!.parAnnee).toMatchObject({ 2019: 200_000, 2025: 260_000, [COURANTE]: 1_000 });
    expect(ligne(c, "Non réparti", "sortie")!.parAnnee).toMatchObject({ 2021: 0, 2022: 10_000, 2023: 0 });
    expect(ligne(c, "À classer", "sortie")!.parAnnee).toMatchObject({ 2023: 0, 2024: 2_000, 2025: 0 });
    expect(ligne(c, "T12 Courses", "sortie")!.parAnnee[2022]).toBe(51_000);
    for (const l of c.parCategorie) expect(Object.keys(l.parAnnee).map(Number)).toEqual(ANNEES);
    expect(c.parCategorie.map((l) => l.nom)).not.toContain("Transfert interne");
    expect(c.parCategorie.map((l) => l.nom)).not.toContain("T12 Taxe foncière");

    const maison = await comparaisonAnnuelle(VUES.maison, MAINTENANT);
    expect(maison.parCategorie.map((l) => l.nom)).not.toContain("Non réparti");
    expect(maison.parCategorie.map((l) => l.nom)).not.toContain("À classer");
    const locatif = await comparaisonAnnuelle(VUES.locatif, MAINTENANT);
    expect(locatif.parCategorie.map((l) => `${l.sens}|${l.nom}`)).toEqual(["entree|T12 Loyer perçu"]);
  });

  test("tri : entrées puis sorties, chacune par le montant de la dernière année complète, décroissant", async () => {
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    const entrees = c.parCategorie.filter((l) => l.sens === "entree").map((l) => l.nom);
    const sorties = c.parCategorie.filter((l) => l.sens === "sortie").map((l) => l.nom);
    expect(c.parCategorie.map((l) => l.sens)).toEqual([...entrees.map(() => "entree"), ...sorties.map(() => "sortie")]);
    expect(entrees).toEqual(["T12 Salaire", "T12 Loyer perçu"]);
    // 2025 (dernière année complète) : courses 500,00 puis loisirs 200,00, même si les loisirs de l'année en cours
    // sont bien plus gros ; puis les lignes à zéro en 2025.
    expect(sorties.slice(0, 2)).toEqual(["T12 Courses", "T12 Loisirs"]);
    expect([...sorties.slice(2)].sort()).toEqual(["Non réparti", "T12 Mensualité", "À classer"].sort());
  });

  test("filtre par bien : seulement ce bien locatif", async () => {
    const chessy = await comparaisonAnnuelle({ type: "locatif", bienId: biens.Chessy }, MAINTENANT);
    expect(chessy.totaux[2020]).toMatchObject({ entreesCentimes: 30_000, sortiesCentimes: 0 });
    const magny = await comparaisonAnnuelle({ type: "locatif", bienId: biens.Magny }, MAINTENANT);
    expect(magny.totaux[2020]).toMatchObject({ entreesCentimes: 0, sortiesCentimes: 0 });
    expect(magny.parCategorie).toEqual([]);
  });

  test("année en cours : comptes non couverts sur ses mois écoulés (pas le mois en cours) ; rien en janvier", async () => {
    // Compte C : suivi depuis le 1er janvier, relevé seulement à partir du 1er avril.
    const compteC = await creerCompte("Compte C", `${COURANTE}-01-01`);
    await creerImport("ofx", compteC, `${COURANTE}-04-01`, `${COURANTE}-12-31`);
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    expect(c.incompletes).toEqual({ 2024: ["Compte B"], [COURANTE]: ["Compte C"] });
    expect(c.totaux[COURANTE]!.ecartResultatCentimes).toBeNull();
    // En avril, janvier à mars sont écoulés : signalé. En janvier, aucun mois écoulé : rien.
    expect((await comparaisonAnnuelle(VUES.foyer, instantDuJour(`${COURANTE}-04-10`))).incompletes[COURANTE]).toEqual(["Compte C"]);
    expect((await comparaisonAnnuelle(VUES.foyer, instantDuJour(`${COURANTE}-01-20`))).incompletes[COURANTE]).toEqual([]);
    // Une fois janvier à mars couverts aussi : plus rien ne manque.
    await creerImport("ofx", compteC, `${COURANTE}-01-01`, `${COURANTE}-03-31`);
    expect((await comparaisonAnnuelle(VUES.foyer, MAINTENANT)).incompletes[COURANTE]).toEqual([]);
  });

  test("une catégorie nommée « À classer » reste une ligne à part de la ligne « À classer »", async () => {
    cats.homonyme = await creerCategorie("À classer", "vie_courante");
    await db.insert(operation).values({
      compteId: comptes.A,
      dateOperation: instantDuJour("2025-09-01"),
      precisionDate: "jour",
      montantCentimes: -3_000,
      libelleOrigine: "Opération inventée",
      libelleNormalise: "OPERATION INVENTEE",
      categorieId: cats.homonyme,
      etat: "sur",
      source: "fichier",
      importId: (await db.select().from(importFichier).where(eq(importFichier.compteId, comptes.A)))[0]!.id,
      empreinte: randomUUID(),
    });
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    const homonymes = c.parCategorie.filter((l) => l.nom === "À classer" && l.sens === "sortie");
    expect(homonymes.map((l) => [l.parAnnee[2024], l.parAnnee[2025]]).sort()).toEqual([[0, 3_000], [2_000, 0]].sort());
  });

  test("aucune opération : l'année en cours seule, tout à zéro", async () => {
    await db.delete(operation);
    const c = await comparaisonAnnuelle(VUES.foyer, MAINTENANT);
    expect(c.annees).toEqual([COURANTE]);
    expect(c.parCategorie).toEqual([]);
    expect(c.incompletes).toEqual({ [COURANTE]: [] });
    expect(c.totaux).toEqual({ [COURANTE]: { entreesCentimes: 0, sortiesCentimes: 0, resultatCentimes: 0, ecartResultatCentimes: null } });
    expect(c.parMois).toHaveLength(12);
    for (const m of c.parMois) expect(m.parAnnee).toEqual({ [COURANTE]: { entreesCentimes: 0, sortiesCentimes: 0, resultatCentimes: 0 } });
  });
});
