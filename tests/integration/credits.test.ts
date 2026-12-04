// Tests d'intégration des fiches de crédit (Bloc 2a, spec §11) : enregistrement (fiche `a_valider` et échéancier
// calculé), modification (upsert des échéances sur (crédit, mois), échéances en trop supprimées, retour à
// `a_valider`), validation, rattachement des prélèvements (crédit posé sur les opérations du groupe sans toucher à leur
// catégorie ni à leur bien, règle portant le crédit et le montant ; deux prêts d'une même banque séparés par leur
// montant), liste des groupes de sorties, découpage de l'écran Comptes
// seulement après validation et égal à la ligne de l'échéancier, journal d'audit sans montant ni libellé.
// Données fabriquées : « Banque Exemple », libellés inventés, adresse @exemple.test.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { instantDuJour, normaliserLibelle } from "@/lib/comptes/libelle";
import { chiffresDuMois } from "@/lib/comptes/totaux";
import { calculerEcheancier, ErreurSaisieCredit } from "@/lib/credits/echeancier";
import type { SaisieCredit } from "@/lib/credits/saisie";
import { appliquerRegles, reclasserOperation } from "@/lib/comptes/regles";
import { enregistrerCredit, groupesDeSorties, lierMensualites, lireCredit, listeCredits, rattacherMensualites, validerCredit } from "@/lib/credits/service";
import { db } from "@/lib/db";
import { bien, categorie, compteBancaire, credit, echeanceCredit, importFichier, journalAudit, operation, regleCategorisation, utilisateur } from "@/lib/db/schema";

let uid: string;
let compteId: string;
let importId: string;
let catCredit: string;
let catCourses: string;
let bcr: string;
let chessy: string;

/** Prêt fabriqué : 12 000,00 € à 1,2 % sur 12 mois à partir de novembre 2025, assurance 5,00 €. */
const SAISIE: SaisieCredit = {
  libelle: "Prêt Exemple intégration",
  banque: "Banque Exemple",
  bienId: null,
  capitalCentimes: 1_200_000,
  tauxPcm: 1200,
  dureeMois: 12,
  debut: "2025-11",
  differeMois: 0,
  differeType: "aucun",
  mensualiteCentimes: 100_652,
  assuranceCentimes: 500,
  repere: { centimes: 1_099_308, jour: "2025-11-10" },
};

async function creerCategorie(nom: string): Promise<string> {
  await db.insert(categorie).values({ nom, nature: "charge" }).onConflictDoNothing();
  return (await db.select().from(categorie).where(eq(categorie.nom, nom)))[0]!.id;
}

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(regleCategorisation);
  await db.delete(echeanceCredit);
  await db.delete(credit);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  await db.delete(utilisateur).where(eq(utilisateur.email, "credits@exemple.test"));
  const [u] = await db.insert(utilisateur).values({ email: "credits@exemple.test", nomAffiche: "Crédits", hashMdp: "x" }).returning({ id: utilisateur.id });
  uid = u!.id;
  const [c] = await db
    .insert(compteBancaire)
    .values({ banque: "Banque Exemple", libelle: "Compte Exemple", titulaire: "commun", type: "courant", suiviDepuis: instantDuJour("2024-01-01") })
    .returning({ id: compteBancaire.id });
  compteId = c!.id;
  const [i] = await db
    .insert(importFichier)
    .values({ sha256: randomUUID(), type: "ofx", compteId, debutAt: new Date(), finAt: new Date(), lues: 0, importees: 0, dejaConnues: 0, ecartees: 0, controle: "ok" })
    .returning({ id: importFichier.id });
  importId = i!.id;
  catCredit = await creerCategorie("Test crédits Mensualités");
  catCourses = await creerCategorie("Test crédits Courses");
  const biens = await db.select().from(bien);
  bcr = biens.find((b) => b.nom === "BCR")!.id;
  chessy = biens.find((b) => b.nom === "Chessy")!.id;
});

type Op = { libelle: string; montant: number; jour?: string; categorieId?: string | null; bienId?: string | null; creditId?: string | null; etat?: "sur" | "a_classer" };
async function ajouter(o: Op): Promise<string> {
  const [r] = await db
    .insert(operation)
    .values({
      compteId,
      dateOperation: instantDuJour(o.jour ?? "2025-12-05"),
      precisionDate: "jour",
      montantCentimes: o.montant,
      libelleOrigine: o.libelle,
      libelleNormalise: normaliserLibelle(o.libelle),
      categorieId: o.categorieId ?? null,
      bienId: o.bienId ?? null,
      creditId: o.creditId ?? null,
      etat: o.etat ?? (o.categorieId ? "sur" : "a_classer"),
      source: "fichier",
      importId,
      empreinte: randomUUID(),
    })
    .returning({ id: operation.id });
  return r!.id;
}
const lire = async (id: string) => (await db.select().from(operation).where(eq(operation.id, id)))[0]!;
const echeances = (creditId: string) => db.select().from(echeanceCredit).where(eq(echeanceCredit.creditId, creditId)).orderBy(echeanceCredit.mois);
const fiche = async (id: string) => (await db.select().from(credit).where(eq(credit.id, id)))[0]!;

describe("enregistrerCredit", () => {
  test("écrit la fiche à valider et son échéancier calculé (mois au 1er, minuit à Paris)", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    expect(await fiche(id)).toMatchObject({
      libelle: SAISIE.libelle,
      banque: "Banque Exemple",
      bienId: null,
      capitalCentimes: 1_200_000,
      tauxPcm: 1200,
      dureeMois: 12,
      debutAt: instantDuJour("2025-11-01"),
      differeMois: 0,
      differeType: "aucun",
      mensualiteCentimes: 100_652,
      assuranceCentimes: 500,
      repereCrdCentimes: 1_099_308,
      repereAt: instantDuJour("2025-11-10"),
      etat: "a_valider",
    });
    const lignes = await echeances(id);
    const calcul = calculerEcheancier(SAISIE);
    expect(lignes).toHaveLength(12);
    expect(lignes[0]!.mois).toEqual(instantDuJour("2025-11-01"));
    expect(lignes[11]!.mois).toEqual(instantDuJour("2026-10-01"));
    expect(lignes.map((l) => [l.capitalCentimes, l.interetsCentimes, l.assuranceCentimes, l.restantDuCentimes])).toEqual(
      calcul.map((l) => [l.capitalCentimes, l.interetsCentimes, l.assuranceCentimes, l.restantDuCentimes]),
    );
    expect(lignes.every((l) => l.origine === "calcul")).toBe(true);

    const lu = await lireCredit(id);
    expect(lu?.fiche).toMatchObject({ debut: "2025-11", repere: { centimes: 1_099_308, jour: "2025-11-10" }, etat: "a_valider", bien: null });
    expect(lu?.echeances.map((e) => e.mois)).toEqual(calcul.map((e) => e.mois));
  });

  test("modifier recalcule (upsert, échéances en trop supprimées) et repasse la fiche à valider", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    await validerCredit(id, uid);
    expect((await fiche(id)).etat).toBe("valide");
    const avant = await echeances(id);

    // Mensualité plus forte : le prêt est remboursé en 10 mois.
    const modifiee: SaisieCredit = { ...SAISIE, id, bienId: chessy, mensualiteCentimes: 121_000, repere: null };
    expect(await enregistrerCredit(modifiee, uid)).toBe(id);
    const apres = await echeances(id);
    expect(apres).toHaveLength(calculerEcheancier(modifiee).length);
    expect(apres.length).toBeLessThan(12);
    // Même ligne mise à jour (même identifiant), pas recréée.
    expect(apres[0]!.id).toBe(avant[0]!.id);
    expect(apres[0]!.capitalCentimes).toBe(121_000 - 1200);
    expect(apres[apres.length - 1]!.restantDuCentimes).toBe(0);
    expect(await fiche(id)).toMatchObject({ etat: "a_valider", bienId: chessy, mensualiteCentimes: 121_000, repereCrdCentimes: null, repereAt: null });
    expect(await db.select().from(credit)).toHaveLength(1);
  });

  test("fiche incohérente ou crédit inconnu : erreur de saisie, rien n'est écrit", async () => {
    await expect(enregistrerCredit({ ...SAISIE, mensualiteCentimes: 1000 }, uid)).rejects.toThrow(new ErreurSaisieCredit("La mensualité ne couvre pas les intérêts."));
    await expect(enregistrerCredit({ ...SAISIE, id: randomUUID() }, uid)).rejects.toThrow(new ErreurSaisieCredit("Ce crédit n'existe pas."));
    expect(await db.select().from(credit)).toHaveLength(0);
    expect(await db.select().from(echeanceCredit)).toHaveLength(0);
  });

  test("bien inconnu : « Ce bien n'existe plus. », rien n'est écrit", async () => {
    await expect(enregistrerCredit({ ...SAISIE, bienId: randomUUID() }, uid)).rejects.toThrow(new ErreurSaisieCredit("Ce bien n'existe plus."));
    expect(await db.select().from(credit)).toHaveLength(0);
  });

  test("validerCredit : crédit inconnu refusé", async () => {
    await expect(validerCredit(randomUUID(), uid)).rejects.toThrow(ErreurSaisieCredit);
  });
});

describe("listeCredits", () => {
  test("capital restant dû du mois courant, état, bien", async () => {
    const id = await enregistrerCredit({ ...SAISIE, bienId: bcr }, uid);
    await enregistrerCredit({ ...SAISIE, libelle: "Prêt Exemple futur", debut: "2030-01" }, uid);
    await validerCredit(id, uid);
    const liste = await listeCredits("2025-12");
    expect(liste.map((c) => c.libelle)).toEqual(["Prêt Exemple futur", "Prêt Exemple intégration"]);
    expect(liste[1]).toMatchObject({ id, etat: "valide", bien: "BCR", banque: "Banque Exemple", restantDuCentimes: calculerEcheancier(SAISIE)[1]!.restantDuCentimes });
    expect(liste[0]).toMatchObject({ etat: "a_valider", restantDuCentimes: 1_200_000 });
    expect((await listeCredits("2027-01"))[1]!.restantDuCentimes).toBe(0);
  });
});

describe("lierMensualites", () => {
  const GROUPE = { libelleNormalise: "ECH PRET EXEMPLE", montantCentimes: 101_152 };

  test("pose le crédit sur les sorties du groupe (libellé et montant) sans toucher catégorie ni bien, et crée la règle", async () => {
    const id = await enregistrerCredit({ ...SAISIE, bienId: chessy }, uid);
    const classee = await ajouter({ libelle: "ECH PRET 123 EXEMPLE", montant: -101_152, categorieId: catCredit, bienId: bcr, jour: "2025-12-05" });
    const classeeAutreCat = await ajouter({ libelle: "ECH PRET 456 EXEMPLE", montant: -101_152, categorieId: catCourses, jour: "2026-01-05" });
    const aClasser = await ajouter({ libelle: "ECH PRET 789 EXEMPLE", montant: -101_152, jour: "2026-02-05" });
    const autreMontant = await ajouter({ libelle: "ECH PRET 321 EXEMPLE", montant: -50_000, categorieId: catCredit });
    const entree = await ajouter({ libelle: "ECH PRET 111 EXEMPLE", montant: 101_152, categorieId: catCourses });
    const autreGroupe = await ajouter({ libelle: "CB COMMERCE EXEMPLE", montant: -101_152, categorieId: catCourses });

    const n = await lierMensualites(id, GROUPE, uid);
    expect(n).toBe(3);
    expect(await lire(classee)).toMatchObject({ creditId: id, categorieId: catCredit, bienId: bcr, etat: "sur" });
    expect(await lire(classeeAutreCat)).toMatchObject({ creditId: id, categorieId: catCourses, bienId: null });
    expect(await lire(autreMontant)).toMatchObject({ creditId: null });
    expect(await lire(entree)).toMatchObject({ creditId: null });
    expect(await lire(autreGroupe)).toMatchObject({ creditId: null });

    // Pas de règle existante : la règle prend la catégorie du couple (catégorie, bien) le plus fréquent des opérations
    // classées du groupe ; à égalité (une fois chacun), le plus récemment utilisé (janvier 2026 : catCourses). Son
    // bien est celui du crédit (Chessy).
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({
      motif: "ECH PRET EXEMPLE",
      sens: "sortie",
      compteId: null,
      montantMinCentimes: 101_152,
      montantMaxCentimes: 101_152,
      categorieId: catCourses,
      bienId: chessy,
      creditId: id,
    });
    // L'opération à classer du groupe suit la règle posée.
    expect(await lire(aClasser)).toMatchObject({ creditId: id, etat: "sur", categorieId: catCourses, bienId: chessy });

    // Les prochaines mensualités de ce montant suivent la règle ; un autre montant, non.
    const suivante = await ajouter({ libelle: "ECH PRET 999 EXEMPLE", montant: -101_152, jour: "2026-03-05" });
    const autre = await ajouter({ libelle: "ECH PRET 998 EXEMPLE", montant: -101_153, jour: "2026-03-05" });
    expect(await appliquerRegles([suivante, autre])).toBe(1);
    expect(await lire(suivante)).toMatchObject({ creditId: id, categorieId: catCourses });
    expect(await lire(autre)).toMatchObject({ creditId: null, etat: "a_classer" });

    const journal = await db.select().from(journalAudit).where(eq(journalAudit.action, "credits.rattachement"));
    expect(journal).toHaveLength(1);
    expect(journal[0]!.cible).toBe(id);
    expect(journal[0]!.details).toEqual({ operations: 3, reglesCreees: 1, reglesMisesAJour: 0 });
  });

  test("deux prêts d'une même banque (même libellé normalisé, montants différents) : deux crédits, deux règles", async () => {
    // Règle générale déjà posée (sans montant, sans crédit) : elle doit rester telle quelle et valoir pour les autres montants.
    await db.insert(regleCategorisation).values({ motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", categorieId: catCredit, bienId: bcr, origine: "classement" });
    const saisieB: SaisieCredit = { ...SAISIE, libelle: "Prêt Exemple B", bienId: chessy, mensualiteCentimes: 80_000, dureeMois: 16, repere: null };
    const a = await enregistrerCredit({ ...SAISIE, bienId: bcr }, uid);
    const b = await enregistrerCredit(saisieB, uid);
    const opA = await ajouter({ libelle: "ECH PRET 11111 EXEMPLE", montant: -101_152, categorieId: catCredit, bienId: bcr, jour: "2025-12-05" });
    const opB = await ajouter({ libelle: "ECH PRET 22222 EXEMPLE", montant: -80_500, categorieId: catCredit, bienId: chessy, jour: "2025-12-06" });

    const groupes = await groupesDeSorties();
    expect(groupes.filter((g) => g.libelleNormalise === "ECH PRET EXEMPLE").map((g) => g.montantCentimes).sort()).toEqual([101_152, 80_500].sort());

    expect(await lierMensualites(a, { libelleNormalise: "ECH PRET EXEMPLE", montantCentimes: 101_152 }, uid)).toBe(1);
    expect(await lierMensualites(b, { libelleNormalise: "ECH PRET EXEMPLE", montantCentimes: 80_500 }, uid)).toBe(1);
    expect(await lire(opA)).toMatchObject({ creditId: a, bienId: bcr });
    expect(await lire(opB)).toMatchObject({ creditId: b, bienId: chessy });

    const regles = await db.select().from(regleCategorisation).orderBy(regleCategorisation.creeAt);
    expect(regles).toHaveLength(3);
    // La règle générale n'a pas changé ; les règles par montant reprennent sa catégorie, avec le bien de leur crédit.
    expect(regles[0]).toMatchObject({ montantMinCentimes: null, montantMaxCentimes: null, categorieId: catCredit, bienId: bcr, creditId: null });
    expect(regles.slice(1).map((r) => [r.montantMinCentimes, r.creditId])).toEqual([
      [101_152, a],
      [80_500, b],
    ]);

    // Import suivant : chaque mensualité va à son crédit ; un autre montant suit la règle générale, sans crédit.
    const [janvierA, janvierB, autre] = [
      await ajouter({ libelle: "ECH PRET 11111 EXEMPLE", montant: -101_152, jour: "2026-01-05" }),
      await ajouter({ libelle: "ECH PRET 22222 EXEMPLE", montant: -80_500, jour: "2026-01-06" }),
      await ajouter({ libelle: "ECH PRET 33333 EXEMPLE", montant: -1_234, jour: "2026-01-07" }),
    ];
    expect(await appliquerRegles([janvierA, janvierB, autre])).toBe(3);
    expect(await lire(janvierA)).toMatchObject({ creditId: a, categorieId: catCredit, bienId: bcr });
    expect(await lire(janvierB)).toMatchObject({ creditId: b, categorieId: catCredit, bienId: chessy });
    expect(await lire(autre)).toMatchObject({ creditId: null, categorieId: catCredit, bienId: bcr });

    // Chacun son découpage : vue maison (BCR, résidence principale) → A ; vue locatif sur Chessy → B.
    await validerCredit(a, uid);
    await validerCredit(b, uid);
    const ligneDe = async (vue: Parameters<typeof chiffresDuMois>[0]) => (await chiffresDuMois(vue, 2025, 12)).sorties.find((l) => l.categorieId === catCredit)!;
    const decA = calculerEcheancier(SAISIE).find((e) => e.mois === "2025-12")!;
    const decB = calculerEcheancier(saisieB).find((e) => e.mois === "2025-12")!;
    const decoupage = (e: typeof decA) => ({ capitalCentimes: e.capitalCentimes, interetsCentimes: e.interetsCentimes, assuranceCentimes: e.assuranceCentimes });
    expect((await ligneDe({ type: "maison" })).decoupage).toEqual(decoupage(decA));
    expect((await ligneDe({ type: "locatif", bienId: chessy })).decoupage).toEqual(decoupage(decB));
    expect((await ligneDe({ type: "foyer" })).decoupage).toEqual({
      capitalCentimes: decA.capitalCentimes + decB.capitalCentimes,
      interetsCentimes: decA.interetsCentimes + decB.interetsCentimes,
      assuranceCentimes: decA.assuranceCentimes + decB.assuranceCentimes,
    });
  });

  test("corriger une mensualité rattachée « pour les semblables » corrige la règle de son montant, et elle seule", async () => {
    await db.insert(regleCategorisation).values({ motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", categorieId: catCredit, bienId: bcr, origine: "classement" });
    const a = await enregistrerCredit({ ...SAISIE, bienId: bcr }, uid);
    const b = await enregistrerCredit({ ...SAISIE, libelle: "Prêt Exemple B", bienId: chessy, mensualiteCentimes: 80_000, dureeMois: 16, repere: null }, uid);
    const opA = await ajouter({ libelle: "ECH PRET 11111 EXEMPLE", montant: -101_152, categorieId: catCredit, bienId: bcr, jour: "2025-12-05" });
    const opB = await ajouter({ libelle: "ECH PRET 22222 EXEMPLE", montant: -80_500, categorieId: catCredit, bienId: chessy, jour: "2025-12-06" });
    const autreMontant = await ajouter({ libelle: "ECH PRET 33333 EXEMPLE", montant: -1_234, categorieId: catCredit, bienId: bcr, jour: "2025-12-07" });
    await lierMensualites(a, { libelleNormalise: "ECH PRET EXEMPLE", montantCentimes: 101_152 }, uid);
    await lierMensualites(b, { libelleNormalise: "ECH PRET EXEMPLE", montantCentimes: 80_500 }, uid);
    const reglesAvant = await db.select().from(regleCategorisation).orderBy(regleCategorisation.creeAt);
    // Mensualité de A importée mais pas encore classée (avant l'application des règles).
    const enAttente = await ajouter({ libelle: "ECH PRET 11111 EXEMPLE", montant: -101_152, jour: "2026-01-05" });

    // (a) Nouvelle catégorie pour la mensualité de A, crédit « Garder », semblables cochée.
    expect(await reclasserOperation(opA, { categorieId: catCourses, bienId: bcr }, true, uid)).toBe(2);
    expect(await lire(opA)).toMatchObject({ categorieId: catCourses, bienId: bcr, creditId: a });
    expect(await lire(enAttente)).toMatchObject({ etat: "sur", categorieId: catCourses, bienId: bcr, creditId: a });
    const plusTard = await ajouter({ libelle: "ECH PRET 11111 EXEMPLE", montant: -101_152, jour: "2026-02-05" });
    const plusTardB = await ajouter({ libelle: "ECH PRET 22222 EXEMPLE", montant: -80_500, jour: "2026-02-06" });
    expect(await appliquerRegles([plusTard, plusTardB])).toBe(2);
    expect(await lire(plusTard)).toMatchObject({ categorieId: catCourses, creditId: a });

    // (b) L'autre prêt (même libellé, autre montant) et la règle sans montant n'ont pas bougé.
    expect(await lire(opB)).toMatchObject({ categorieId: catCredit, bienId: chessy, creditId: b });
    expect(await lire(plusTardB)).toMatchObject({ categorieId: catCredit, bienId: chessy, creditId: b });
    const reglesApres = await db.select().from(regleCategorisation).orderBy(regleCategorisation.creeAt);
    expect(reglesApres).toHaveLength(3);
    expect(reglesApres[0]).toEqual(reglesAvant[0]);
    expect(reglesApres[2]).toEqual(reglesAvant[2]);
    expect(reglesApres[1]).toMatchObject({ montantMinCentimes: 101_152, categorieId: catCourses, bienId: bcr, creditId: a });

    // (c) Sans règle au montant exact : comme avant, c'est la règle sans montant qui est corrigée.
    const semblable = await ajouter({ libelle: "ECH PRET 33333 EXEMPLE", montant: -1_234, jour: "2026-01-07" });
    expect(await reclasserOperation(autreMontant, { categorieId: catCourses, bienId: null }, true, uid)).toBe(2);
    expect(await lire(semblable)).toMatchObject({ etat: "sur", categorieId: catCourses, bienId: null, creditId: null });
    const finales = await db.select().from(regleCategorisation).orderBy(regleCategorisation.creeAt);
    expect(finales[0]).toMatchObject({ montantMinCentimes: null, categorieId: catCourses, bienId: null, creditId: null, origine: "classement" });
    expect(finales.slice(1)).toEqual(reglesApres.slice(1));
  });

  test("règle existante : garde sa catégorie et son bien (catégorie choisie signalée) ; une opération d'un autre crédit n'est pas touchée", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    const autre = await enregistrerCredit({ ...SAISIE, libelle: "Prêt Exemple autre" }, uid);
    await db.insert(regleCategorisation).values({
      motif: "ECH PRET EXEMPLE",
      compteId: null,
      sens: "sortie",
      montantMinCentimes: 100,
      montantMaxCentimes: 100,
      categorieId: catCredit,
      bienId: bcr,
      origine: "classement",
    });
    const op = await ajouter({ libelle: "ECH PRET 1 EXEMPLE", montant: -100, categorieId: catCourses });
    const dejaLiee = await ajouter({ libelle: "ECH PRET 2 EXEMPLE", montant: -100, categorieId: catCredit, creditId: autre });

    const issue = await rattacherMensualites(id, { libelleNormalise: "ECH PRET EXEMPLE", montantCentimes: 100, categorieId: catCourses }, uid);
    expect(issue).toEqual({ operations: 1, regle: "mise_a_jour", categorieGardee: true });
    expect(await lire(op)).toMatchObject({ creditId: id, categorieId: catCourses, bienId: null });
    expect(await lire(dejaLiee)).toMatchObject({ creditId: autre });
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({ categorieId: catCredit, bienId: bcr, creditId: id, montantMinCentimes: 100 });
  });

  test("groupe sans catégorie connue : il faut en choisir une ; avec la catégorie choisie, le bien du crédit", async () => {
    const id = await enregistrerCredit({ ...SAISIE, bienId: chessy }, uid);
    const op = await ajouter({ libelle: "PRLV PRET EXEMPLE", montant: -100 });
    const groupe = { libelleNormalise: "PRLV PRET EXEMPLE", montantCentimes: 100 };
    await expect(lierMensualites(id, groupe, uid)).rejects.toThrow(ErreurSaisieCredit);
    expect(await lire(op)).toMatchObject({ creditId: null, etat: "a_classer" });
    const issue = await rattacherMensualites(id, { ...groupe, categorieId: catCredit }, uid);
    expect(issue).toEqual({ operations: 1, regle: "creee", categorieGardee: false });
    expect(await lire(op)).toMatchObject({ creditId: id, categorieId: catCredit, bienId: chessy, etat: "sur" });
  });

  test("crédit ou catégorie inconnus, groupe vide : erreur de saisie", async () => {
    await expect(lierMensualites(randomUUID(), GROUPE, uid)).rejects.toThrow(new ErreurSaisieCredit("Ce crédit n'existe pas."));
    const id = await enregistrerCredit(SAISIE, uid);
    await expect(lierMensualites(id, { libelleNormalise: "RIEN DU TOUT", montantCentimes: 100 }, uid)).rejects.toThrow(ErreurSaisieCredit);
    await ajouter({ libelle: "ECH PRET EXEMPLE", montant: -101_152 });
    await expect(lierMensualites(id, { ...GROUPE, categorieId: randomUUID() }, uid)).rejects.toThrow(new ErreurSaisieCredit("Cette catégorie n'existe plus."));
  });
});

describe("groupesDeSorties", () => {
  test("sorties sans crédit par (libellé normalisé, montant), plus nombreux d'abord, avec période ; 50 au plus", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    await ajouter({ libelle: "ECH PRET 1 EXEMPLE", montant: -100, categorieId: catCredit, jour: "2025-11-05" });
    await ajouter({ libelle: "ECH PRET 2 EXEMPLE", montant: -100, jour: "2026-01-05" });
    await ajouter({ libelle: "ECH PRET 4 EXEMPLE", montant: -200 });
    await ajouter({ libelle: "ECH PRET 3 EXEMPLE", montant: -100, categorieId: catCredit, creditId: id });
    await ajouter({ libelle: "VIR ENTRANT EXEMPLE", montant: 300 });
    const groupes = await groupesDeSorties();
    expect(groupes.map((g) => [g.libelleNormalise, g.montantCentimes, g.nombre])).toEqual([
      ["ECH PRET EXEMPLE", 100, 2],
      ["ECH PRET EXEMPLE", 200, 1],
    ]);
    expect(groupes[0]!.exemple).toMatch(/^ECH PRET \d EXEMPLE$/);
    expect(groupes[0]!.premier).toEqual(instantDuJour("2025-11-05"));
    expect(groupes[0]!.dernier).toEqual(instantDuJour("2026-01-05"));

    for (let i = 0; i < 60; i++) await ajouter({ libelle: `CB COMMERCE ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))} EXEMPLE`, montant: -10 });
    expect(await groupesDeSorties()).toHaveLength(50);
  });
});

describe("découpage de l'écran Comptes", () => {
  test("seulement après validation, et égal à la ligne de l'échéancier du mois", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    // Avec un bien : une charge sans bien irait sous « Non réparti », sans découpage.
    await ajouter({ libelle: "ECH PRET EXEMPLE", montant: -101_152, categorieId: catCredit, bienId: bcr, jour: "2025-12-05" });
    await lierMensualites(id, { libelleNormalise: "ECH PRET EXEMPLE", montantCentimes: 101_152 }, uid);

    const ligneCredit = async () => (await chiffresDuMois({ type: "foyer" }, 2025, 12)).sorties.find((l) => l.categorieId === catCredit)!;
    expect((await ligneCredit()).decoupage).toBeUndefined();

    await validerCredit(id, uid);
    const decembre = calculerEcheancier(SAISIE).find((e) => e.mois === "2025-12")!;
    expect((await ligneCredit()).decoupage).toEqual({
      capitalCentimes: decembre.capitalCentimes,
      interetsCentimes: decembre.interetsCentimes,
      assuranceCentimes: decembre.assuranceCentimes,
    });
    expect((await ligneCredit()).totalCentimes).toBe(101_152);

    // Modifiée, la fiche repasse à valider : plus de découpage.
    await enregistrerCredit({ ...SAISIE, id }, uid);
    expect((await ligneCredit()).decoupage).toBeUndefined();

    const journal = await db.select().from(journalAudit).where(and(eq(journalAudit.cible, id)));
    expect(journal.map((j) => j.action).sort()).toEqual(["credits.enregistrement", "credits.enregistrement", "credits.rattachement", "credits.validation"]);
    // Ni montant ni libellé dans les détails : des compteurs seulement.
    for (const j of journal) {
      const texte = JSON.stringify(j.details);
      expect(texte).not.toContain("Prêt");
      expect(texte).not.toContain("1200000");
      expect(texte).not.toContain("100652");
    }
  });
});
