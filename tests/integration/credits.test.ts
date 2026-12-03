// Tests d'intégration des fiches de crédit (Bloc 2a, spec §11) : enregistrement (fiche `a_valider` et échéancier
// calculé), modification (upsert des échéances sur (crédit, mois), échéances en trop supprimées, retour à
// `a_valider`), validation, rattachement des prélèvements (crédit posé sur les opérations du groupe sans toucher à leur
// catégorie ni à leur bien, règle portant le crédit), liste des groupes de sorties, découpage de l'écran Comptes
// seulement après validation et égal à la ligne de l'échéancier, journal d'audit sans montant ni libellé.
// Données fabriquées : « Banque Exemple », libellés inventés, adresse @exemple.test.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { instantDuJour, normaliserLibelle } from "@/lib/comptes/libelle";
import { chiffresDuMois } from "@/lib/comptes/totaux";
import { calculerEcheancier, ErreurSaisieCredit } from "@/lib/credits/echeancier";
import type { SaisieCredit } from "@/lib/credits/saisie";
import { enregistrerCredit, groupesDeSorties, lierMensualites, lireCredit, listeCredits, validerCredit } from "@/lib/credits/service";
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
  test("pose le crédit sur les sorties du groupe sans toucher catégorie ni bien, et crée la règle", async () => {
    const id = await enregistrerCredit({ ...SAISIE, bienId: chessy }, uid);
    const classee = await ajouter({ libelle: "ECH PRET 123 EXEMPLE", montant: -101_152, categorieId: catCredit, bienId: bcr });
    const classeeAutreCat = await ajouter({ libelle: "ECH PRET 456 EXEMPLE", montant: -101_152, categorieId: catCourses, jour: "2026-01-05" });
    const aClasser = await ajouter({ libelle: "ECH PRET 789 EXEMPLE", montant: -101_152, jour: "2026-02-05" });
    const entree = await ajouter({ libelle: "ECH PRET 111 EXEMPLE", montant: 5_000, categorieId: catCourses });
    const autreGroupe = await ajouter({ libelle: "CB COMMERCE EXEMPLE", montant: -1_000, categorieId: catCourses });

    const n = await lierMensualites(id, { libelleNormalise: "ECH PRET EXEMPLE" }, uid);
    expect(n).toBe(3);
    expect(await lire(classee)).toMatchObject({ creditId: id, categorieId: catCredit, bienId: bcr, etat: "sur" });
    expect(await lire(classeeAutreCat)).toMatchObject({ creditId: id, categorieId: catCourses, bienId: null });
    // L'opération à classer suit la règle posée : catégorie la plus fréquente du groupe, bien du crédit à défaut.
    expect(await lire(aClasser)).toMatchObject({ creditId: id, etat: "sur" });
    expect(await lire(entree)).toMatchObject({ creditId: null });
    expect(await lire(autreGroupe)).toMatchObject({ creditId: null });

    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({ motif: "ECH PRET EXEMPLE", sens: "sortie", compteId: null, creditId: id });
    expect([catCredit, catCourses]).toContain(regles[0]!.categorieId);
    expect((await lire(aClasser)).categorieId).toBe(regles[0]!.categorieId);

    // Les prochaines mensualités suivent la règle.
    const suivante = await ajouter({ libelle: "ECH PRET 999 EXEMPLE", montant: -101_152, jour: "2026-03-05" });
    const { appliquerRegles } = await import("@/lib/comptes/regles");
    expect(await appliquerRegles([suivante])).toBe(1);
    expect(await lire(suivante)).toMatchObject({ creditId: id, categorieId: regles[0]!.categorieId });

    const journal = await db.select().from(journalAudit).where(eq(journalAudit.action, "credits.rattachement"));
    expect(journal).toHaveLength(1);
    expect(journal[0]!.cible).toBe(id);
    expect(journal[0]!.details).toEqual({ operations: 3, reglesCreees: 1, reglesMisesAJour: 0 });
  });

  test("règle existante : garde sa catégorie et son bien, reçoit le crédit ; une opération d'un autre crédit n'est pas touchée", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    const autre = await enregistrerCredit({ ...SAISIE, libelle: "Prêt Exemple autre" }, uid);
    await db.insert(regleCategorisation).values({ motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", categorieId: catCredit, bienId: bcr, origine: "classement" });
    const op = await ajouter({ libelle: "ECH PRET 1 EXEMPLE", montant: -100, categorieId: catCourses });
    const dejaLiee = await ajouter({ libelle: "ECH PRET 2 EXEMPLE", montant: -100, categorieId: catCredit, creditId: autre });

    expect(await lierMensualites(id, { libelleNormalise: "ECH PRET EXEMPLE" }, uid)).toBe(1);
    expect(await lire(op)).toMatchObject({ creditId: id, categorieId: catCourses, bienId: null });
    expect(await lire(dejaLiee)).toMatchObject({ creditId: autre });
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({ categorieId: catCredit, bienId: bcr, creditId: id });
  });

  test("groupe sans catégorie connue : il faut en choisir une ; avec la catégorie choisie, le bien du crédit", async () => {
    const id = await enregistrerCredit({ ...SAISIE, bienId: chessy }, uid);
    const op = await ajouter({ libelle: "PRLV PRET EXEMPLE", montant: -100 });
    await expect(lierMensualites(id, { libelleNormalise: "PRLV PRET EXEMPLE" }, uid)).rejects.toThrow(ErreurSaisieCredit);
    expect(await lire(op)).toMatchObject({ creditId: null, etat: "a_classer" });
    expect(await lierMensualites(id, { libelleNormalise: "PRLV PRET EXEMPLE", categorieId: catCredit }, uid)).toBe(1);
    expect(await lire(op)).toMatchObject({ creditId: id, categorieId: catCredit, bienId: chessy, etat: "sur" });
  });

  test("crédit inconnu ou groupe vide : erreur de saisie", async () => {
    await expect(lierMensualites(randomUUID(), { libelleNormalise: "ECH PRET EXEMPLE" }, uid)).rejects.toThrow(ErreurSaisieCredit);
    const id = await enregistrerCredit(SAISIE, uid);
    await expect(lierMensualites(id, { libelleNormalise: "RIEN DU TOUT" }, uid)).rejects.toThrow(ErreurSaisieCredit);
  });
});

describe("groupesDeSorties", () => {
  test("sorties à classer et classées sans crédit, par libellé normalisé, plus nombreux d'abord, 50 au plus", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    await ajouter({ libelle: "ECH PRET 1 EXEMPLE", montant: -100, categorieId: catCredit });
    await ajouter({ libelle: "ECH PRET 2 EXEMPLE", montant: -200 });
    await ajouter({ libelle: "ECH PRET 3 EXEMPLE", montant: -300, categorieId: catCredit, creditId: id });
    await ajouter({ libelle: "VIR ENTRANT EXEMPLE", montant: 300 });
    await ajouter({ libelle: "CB UNIQUE EXEMPLE", montant: -50 });
    const groupes = await groupesDeSorties();
    expect(groupes.map((g) => g.libelleNormalise)).toEqual(["ECH PRET EXEMPLE", "CB UNIQUE EXEMPLE"]);
    expect(groupes[0]).toMatchObject({ nombre: 2, totalCentimes: -300 });
    expect(groupes[0]!.exemple).toMatch(/^ECH PRET \d EXEMPLE$/);

    for (let i = 0; i < 60; i++) await ajouter({ libelle: `CB COMMERCE ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))} EXEMPLE`, montant: -10 });
    expect(await groupesDeSorties()).toHaveLength(50);
  });
});

describe("découpage de l'écran Comptes", () => {
  test("seulement après validation, et égal à la ligne de l'échéancier du mois", async () => {
    const id = await enregistrerCredit(SAISIE, uid);
    // Avec un bien : une charge sans bien irait sous « Non réparti », sans découpage.
    await ajouter({ libelle: "ECH PRET EXEMPLE", montant: -101_152, categorieId: catCredit, bienId: bcr, jour: "2025-12-05" });
    await lierMensualites(id, { libelleNormalise: "ECH PRET EXEMPLE" }, uid);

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
