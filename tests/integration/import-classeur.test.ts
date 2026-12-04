// Tests d'intégration de l'import du grand livre (spec Bloc 2 §7) : import à blanc sans écriture, refus tant qu'il
// reste une décision, import complet (totaux par année et par compte au centime), idempotence, corrections manuelles
// conservées (Review Focus 4), ligne retirée du classeur, opérations de source « fichier » intactes, refus tant que des
// relevés d'avant 2024 sont en base (I-3), nature des catégories et type des biens corrigés à la relance (I-4).
// Le classeur est fabriqué ici avec exceljs : comptes, catégories, libellés et montants inventés.
import ExcelJS from "exceljs";
import { and, asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { proposerCorrespondance, type Correspondance } from "@/lib/classeur/correspondance";
import { importerClasseur } from "@/lib/classeur/import";
import { ErreurClasseur, lireGrandLivre } from "@/lib/classeur/lecture";
import { instantDuJour } from "@/lib/comptes/libelle";
import { classerGroupe } from "@/lib/comptes/regles";
import { db } from "@/lib/db";
import { bien, categorie, compteBancaire, importFichier, journalAudit, operation, regleCategorisation, utilisateur } from "@/lib/db/schema";

/** Ligne fabriquée ; montant en centimes (null = cellule vide), écrit dans le tableur en euros (flottant). */
type Ligne = { annee: number; mois: number | string; compte: string; categorie: string; statut: string; centimes: number | null; sous: string };

const A = "Compte Exemple A";
const B = "Compte Exemple B";
const PRO = "Compte Pro Exemple";

/** Grand livre fabriqué : 2019 à 2023, deux comptes suivis, un compte exclu, et chaque cas particulier. */
function grandLivre(): Ligne[] {
  const l: Ligne[] = [];
  let k = 0;
  for (let annee = 2019; annee <= 2023; annee += 1) {
    for (let mois = 1; mois <= 12; mois += 1) {
      k += 1;
      l.push({ annee, mois, compte: A, categorie: "JM - Chessy Revenus", statut: "Passé", centimes: 65000 + (k % 7), sous: "Loyer exemple" });
      l.push({ annee, mois, compte: A, categorie: "JM - Chessy Charges", statut: "passé", centimes: -(12037 + k * 11), sous: "Charges exemple" });
      if (annee < 2021 || (annee === 2021 && mois <= 6)) {
        l.push({ annee, mois, compte: B, categorie: "XX - Bien Divers", statut: "PASsé", centimes: -999, sous: "Abonnement exemple" });
      }
      l.push({ annee, mois, compte: PRO, categorie: "XX - Bien Divers", statut: "Passé", centimes: 100000, sous: "Activité exemple" });
      if (mois === 6) l.push({ annee, mois, compte: A, categorie: "", statut: "Passé", centimes: -4250, sous: "Sans catégorie" });
    }
    l.push({ annee: annee + 5, mois: 1, compte: A, categorie: "JM - Chessy Charges", statut: "Prévisionnel", centimes: -50000, sous: "Prévu" });
  }
  l.push(
    // Deux lignes identiques (même compte, mois, montant) : départagées par le rang.
    { annee: 2020, mois: "Mars", compte: B, categorie: "XX - Bien Divers", statut: "Passé", centimes: -999, sous: "Doublon exemple" },
    { annee: 2020, mois: "Mars", compte: B, categorie: "XX - Bien Divers", statut: "Passé", centimes: -999, sous: "Doublon exemple" },
    { annee: 2022, mois: 5, compte: A, categorie: "Transfert interne", statut: "Passé", centimes: -30000, sous: "Virement exemple" },
    { annee: 2022, mois: 7, compte: A, categorie: "jm - chessy  charges", statut: "Passé", centimes: -1, sous: "Variante d'écriture" },
    { annee: 2022, mois: 8, compte: A, categorie: "XX - Poubelle", statut: "Passé", centimes: 0, sous: "Montant nul" },
    { annee: 2020, mois: 12, compte: "TOTAL", categorie: "", statut: "", centimes: 1234500, sous: "" },
    { annee: 2021, mois: 1, compte: A, categorie: "JM - Chessy Charges", statut: "Passé", centimes: null, sous: "Sans montant" },
    { annee: 2022, mois: 2, compte: A, categorie: "JM - Chessy Charges", statut: "Dans CB", centimes: -1520, sous: "Détail carte" },
    { annee: 2022, mois: 3, compte: A, categorie: "JM - Chessy Charges", statut: "CB", centimes: -700, sous: "Détail carte" },
    // « Passé » après la bascule : les fichiers bancaires font foi, la ligne est écartée sans décision à prendre.
    { annee: 2024, mois: 2, compte: A, categorie: "XX - Après bascule", statut: "Passé", centimes: -100, sous: "Après bascule" },
    // Sans compte : écartée, sans décision à prendre sur sa catégorie.
    { annee: 2021, mois: 3, compte: "", categorie: "XX - Orpheline", statut: "Passé", centimes: -50, sous: "Sans compte" },
  );
  return l;
}

const PREMIERE = 27; // l'en-tête est en ligne 26

/** Numéro de ligne (dans le tableur) d'une ligne du grand livre fabriqué. */
const numeroDe = (lignes: Ligne[], cible: Partial<Ligne>) =>
  PREMIERE + lignes.findIndex((l) => Object.entries(cible).every(([cle, v]) => l[cle as keyof Ligne] === v));

async function fabriquer(lignes: Ligne[]): Promise<Buffer> {
  const classeur = new ExcelJS.Workbook();
  classeur.addWorksheet("Divers").addRow(["Ne jamais lire", 1]);
  const f = classeur.addWorksheet("COMPTES");
  f.getCell("A1").value = "Comptes";
  f.getRow(26).values = ["Année", "Mois", "Compte", "Catégorie", "Statut", "Montant", "Sous-Catégorie", "Commentaires"];
  lignes.forEach((l, i) => {
    f.getRow(PREMIERE + i).values = [l.annee, l.mois, l.compte, l.categorie, l.statut, l.centimes === null ? null : l.centimes / 100, l.sous, ""];
  });
  return Buffer.from(await classeur.xlsx.writeBuffer());
}

/** Correspondance validée par « Jeff » : A et B suivis (B fermé fin juin 2021), le compte pro exclu. */
function valider(c: Correspondance, lignes: Ligne[]): Correspondance {
  const v: Correspondance = structuredClone(c);
  v.comptes[A] = { decision: "compte", banque: "Banque Exemple", libelle: "Compte joint", titulaire: "commun", type: "courant" };
  v.comptes[B] = { decision: "compte", banque: "Banque Exemple", libelle: "Livret exemple", titulaire: "jeff", type: "epargne", closLe: "2021-06" };
  v.comptes[PRO] = { decision: "exclu" };
  v.categories["JM - Chessy Revenus"] = { decision: "valide", categorie: "Chessy loyers", nature: "revenu", bien: "Chessy" };
  v.categories["JM - Chessy Charges"] = { decision: "valide", categorie: "Chessy charges", nature: "charge", bien: "Chessy" };
  v.categories["jm - chessy  charges"] = { decision: "valide", categorie: "Chessy charges", nature: "charge", bien: "Chessy" };
  v.categories["XX - Bien Divers"] = { decision: "valide", categorie: "Divers exemple", nature: "divers", bien: null };
  v.categories["Transfert interne"] = { decision: "valide", categorie: "Transfert interne", nature: "transfert_interne", bien: null };
  v.categories["XX - Poubelle"] = { decision: "valide", categorie: "", nature: "divers", bien: null };
  v.lignesDiverses[String(numeroDe(lignes, { statut: "Dans CB" }))] = "importer";
  v.lignesDiverses[String(numeroDe(lignes, { statut: "CB" }))] = "ignorer";
  return v;
}

/** Correspondance proposée puis validée pour ce grand livre. */
async function correspondancePour(lignes: Ligne[], octets: Buffer): Promise<Correspondance> {
  const lu = await lireGrandLivre(octets);
  return valider(proposerCorrespondance([...lu.lignes, ...lu.diverses]), lignes);
}

/** Lignes qui doivent être importées, calculées ici sans passer par le code testé. */
function attendues(lignes: Ligne[]): Ligne[] {
  return lignes.filter(
    (l) =>
      l.centimes !== null &&
      l.compte !== PRO &&
      l.compte !== "TOTAL" &&
      l.compte !== "" &&
      l.annee < 2024 &&
      ["Passé", "passé", "PASsé", "Dans CB"].includes(l.statut),
  );
}

const LIBELLE_COMPTE: Record<string, string> = { [A]: "Compte joint", [B]: "Livret exemple" };

/** Totaux attendus par "année|libellé du compte de l'appli". */
function totauxAttendus(lignes: Ligne[]): Record<string, number> {
  const t: Record<string, number> = {};
  for (const l of attendues(lignes)) {
    const cle = `${l.annee}|${LIBELLE_COMPTE[l.compte]}`;
    t[cle] = (t[cle] ?? 0) + l.centimes!;
  }
  return t;
}

/** Totaux en base, par "année (Paris)|libellé du compte". */
async function totauxEnBase(): Promise<Record<string, number>> {
  const lignes = await db
    .select({
      annee: sql<number>`extract(year from ${operation.dateOperation} at time zone 'Europe/Paris')::int`,
      compte: compteBancaire.libelle,
      somme: sql<string>`sum(${operation.montantCentimes})::bigint`,
    })
    .from(operation)
    .innerJoin(compteBancaire, eq(operation.compteId, compteBancaire.id))
    .where(eq(operation.source, "classeur"))
    .groupBy(sql`1`, compteBancaire.libelle);
  return Object.fromEntries(lignes.map((l) => [`${l.annee}|${l.compte}`, Number(l.somme)]));
}

const nombreOperations = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(operation))[0]!.n;

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  await db.delete(regleCategorisation);
  await db.delete(categorie);
  await db.delete(bien);
});

describe("import à blanc", () => {
  test("rien n'est écrit, le compte rendu est rempli et des décisions restent à prendre", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const lu = await lireGrandLivre(octets);
    const r = await importerClasseur(octets, proposerCorrespondance([...lu.lignes, ...lu.diverses]), false);
    expect(await nombreOperations()).toBe(0);
    expect((await db.select().from(compteBancaire)).length).toBe(0);
    expect((await db.select().from(importFichier)).length).toBe(0);
    expect(r.aDecider).toBe(3 + 6 + 2); // 3 comptes, 6 écritures de catégories, 2 lignes de statut divers
    expect(Object.keys(r.parAnnee).map(Number)).toEqual([2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028]);
    expect(r.parAnnee[2019]!.lues).toBe(12 * 4 + 1);
    expect(r.parAnnee[2024]!.ecartees).toEqual({ previsionnel: 1, apres_bascule: 1 });
    expect(r.parAnnee[2021]!.ecartees).toEqual({ compte_a_decider: 12 * 4 + 1 - 6, sans_montant: 1, sans_compte: 1 });
    expect(r.application).toBeUndefined();
    // Comptes encore à décider : leurs lignes ne sont comptées ni importées ni dans les totaux.
    expect(r.parAnnee[2019]!.importees).toBe(0);
    expect(r.parAnnee[2019]!.ecartees).toEqual({ compte_a_decider: 49 });
  });

  test("avec la correspondance validée : compte rendu identique à celui de l'import réel, toujours sans écriture", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    const blanc = await importerClasseur(octets, c, false);
    expect(blanc.aDecider).toBe(0);
    expect(await nombreOperations()).toBe(0);
    const { application, ...reel } = await importerClasseur(octets, c, true);
    expect(reel).toEqual(blanc);
    expect(application).toEqual({ nouvelles: attendues(lignes).length, misesAJour: 0, supprimees: 0, conservees: 0, categoriesModifiees: 0, biensModifies: 0 });
  });

  test("appliquer avec une décision restante → lève, rien n'est écrit", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    c.categories["XX - Poubelle"] = { decision: "a_decider", categorie: "", nature: "divers", bien: null };
    await expect(importerClasseur(octets, c, true)).rejects.toThrow(ErreurClasseur);
    await expect(importerClasseur(octets, c, true)).rejects.toThrow("Il reste 1 décision à prendre");
    expect(await nombreOperations()).toBe(0);
  });
});

describe("import complet", () => {
  test("totaux par année et par compte égaux au centime ; ni prévisionnel, ni compte exclu, ni total", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const r = await importerClasseur(octets, await correspondancePour(lignes, octets), true);

    expect(await totauxEnBase()).toEqual(totauxAttendus(lignes));
    expect(await nombreOperations()).toBe(attendues(lignes).length);
    for (const annee of [2019, 2020, 2021, 2022, 2023]) {
      const gardees = attendues(lignes).filter((l) => l.annee === annee);
      expect(r.parAnnee[annee]!.importees).toBe(gardees.length);
      expect(r.parAnnee[annee]!.entreesCentimes).toBe(gardees.filter((l) => l.centimes! > 0).reduce((s, l) => s + l.centimes!, 0));
      expect(r.parAnnee[annee]!.sortiesCentimes).toBe(gardees.filter((l) => l.centimes! < 0).reduce((s, l) => s + l.centimes!, 0));
    }
    expect(r.parAnnee[2019]!.ecartees).toEqual({ compte_exclu: 12 });
    expect(r.parAnnee[2020]!.ecartees).toEqual({ compte_exclu: 12, total: 1 });
    expect(r.parAnnee[2021]!.ecartees).toEqual({ compte_exclu: 12, sans_montant: 1, sans_compte: 1 });
    expect(r.parAnnee[2024]!.ecartees).toEqual({ previsionnel: 1, apres_bascule: 1 });
    expect(r.parAnnee[2024]!.importees).toBe(0);
    expect(r.parAnnee[2022]!.ecartees).toEqual({ compte_exclu: 12, statut_divers: 1 });
    expect(r.parAnnee[2022]!.aClasser).toBe(2); // juin sans catégorie, « XX - Poubelle » validée sans catégorie
    expect(r.aDecider).toBe(0);

    const comptes = await db.select().from(compteBancaire).orderBy(asc(compteBancaire.libelle));
    expect(comptes.map((c) => [c.banque, c.libelle, c.titulaire, c.type])).toEqual([
      ["Banque Exemple", "Compte joint", "commun", "courant"],
      ["Banque Exemple", "Livret exemple", "jeff", "epargne"],
    ]);
    expect(comptes[0]!.suiviDepuis).toEqual(instantDuJour("2019-01-01"));
    expect(comptes[0]!.closAt).toBeNull();
    expect(comptes[1]!.closAt).toEqual(instantDuJour("2021-07-01")); // fin de juin 2021

    const [loyer] = await db.select().from(operation).where(eq(operation.libelleOrigine, "Loyer exemple")).orderBy(asc(operation.dateOperation)).limit(1);
    expect(loyer).toMatchObject({
      dateOperation: instantDuJour("2019-01-01"),
      precisionDate: "mois",
      montantCentimes: 65001,
      libelleNormalise: "LOYER EXEMPLE",
      etat: "sur",
      classeeManuellement: false,
      source: "classeur",
    });
    expect(loyer!.empreinte).toMatch(/^classeur:[0-9a-f]{64}$/);
    const [cat] = await db.select().from(categorie).where(eq(categorie.id, loyer!.categorieId!));
    expect(cat).toMatchObject({ nom: "Chessy loyers", nature: "revenu" });
    const [b] = await db.select().from(bien).where(eq(bien.id, loyer!.bienId!));
    expect(b!.nom).toBe("Chessy");
    expect((await db.select().from(categorie)).map((c) => c.nom).sort()).toEqual(["Chessy charges", "Chessy loyers", "Divers exemple", "Transfert interne"]);

    const sansCategorie = await db.select().from(operation).where(eq(operation.etat, "a_classer"));
    expect(sansCategorie.every((o) => o.categorieId === null)).toBe(true);
    expect(sansCategorie).toHaveLength(5 + 1);

    const doublons = await db.select().from(operation).where(eq(operation.libelleOrigine, "Doublon exemple"));
    expect(doublons).toHaveLength(2);

    // Le journal est inaltérable (il garde les entrées des tests précédents) : on lit la dernière entrée.
    const audit = await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.import_classeur")).orderBy(asc(journalAudit.creeAt));
    expect(audit.at(-1)!.details).toMatchObject({ importees: attendues(lignes).length, nouvelles: attendues(lignes).length, supprimees: 0, conservees: 0 });
    expect(JSON.stringify(audit)).not.toMatch(/Exemple|Chessy|Loyer|joint/);
  });

  test("relance : même nombre d'opérations, mêmes identifiants", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await importerClasseur(octets, c, true);
    const avant = (await db.select({ id: operation.id }).from(operation).orderBy(asc(operation.id))).map((o) => o.id);
    await importerClasseur(octets, c, true);
    const apres = (await db.select({ id: operation.id }).from(operation).orderBy(asc(operation.id))).map((o) => o.id);
    expect(apres).toEqual(avant);
    expect((await db.select().from(compteBancaire)).length).toBe(2);
    expect((await db.select().from(importFichier)).length).toBe(1);
  });
});

describe("relance après corrections (Review Focus 4)", () => {
  test("une opération reclassée à la main garde sa catégorie ; les autres suivent la correspondance corrigée", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await importerClasseur(octets, c, true);
    const [autre] = await db.insert(categorie).values({ nom: "Catégorie corrigée", nature: "charge" }).returning();
    const charges = await db.select().from(operation).where(eq(operation.libelleOrigine, "Charges exemple")).orderBy(asc(operation.dateOperation));
    const corrigee = charges[0]!;
    await db.update(operation).set({ categorieId: autre!.id, bienId: null, classeeManuellement: true }).where(eq(operation.id, corrigee.id));

    // Jeff corrige l'écriture dans la correspondance et relance.
    c.categories["JM - Chessy Charges"] = { decision: "valide", categorie: "Chessy entretien", nature: "travaux", bien: null };
    await importerClasseur(octets, c, true);

    const [apres] = await db.select().from(operation).where(eq(operation.id, corrigee.id));
    expect(apres).toMatchObject({ categorieId: autre!.id, bienId: null, classeeManuellement: true });
    const [entretien] = await db.select().from(categorie).where(eq(categorie.nom, "Chessy entretien"));
    expect(entretien!.nature).toBe("travaux");
    const suivantes = await db.select().from(operation).where(eq(operation.libelleOrigine, "Charges exemple"));
    expect(suivantes).toHaveLength(charges.length);
    expect(suivantes.filter((o) => o.id !== corrigee.id).every((o) => o.categorieId === entretien!.id && o.bienId === null)).toBe(true);

    // Une écriture validée « sans catégorie » ne remet jamais « à classer » une opération déjà classée.
    c.categories["JM - Chessy Charges"] = { decision: "valide", categorie: "", nature: "charge", bien: null };
    const r = await importerClasseur(octets, c, true);
    expect(r.application!.misesAJour).toBe(0);
    const toujours = await db.select().from(operation).where(eq(operation.libelleOrigine, "Charges exemple"));
    expect(toujours.filter((o) => o.id !== corrigee.id).every((o) => o.etat === "sur" && o.categorieId === entretien!.id)).toBe(true);
    expect(toujours.find((o) => o.id === corrigee.id)).toMatchObject({ categorieId: autre!.id, etat: "sur" });
  });

  test("lignes importées à classer puis classées par groupe dans l'appli : la relance ne les remet pas à classer", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await importerClasseur(octets, c, true);
    const [u] = await db.insert(utilisateur).values({ email: "classeur@exemple.test", nomAffiche: "Classeur", hashMdp: "x" }).returning();
    const [cat] = await db.insert(categorie).values({ nom: "Classée dans l'appli", nature: "divers" }).returning();
    const classees = await classerGroupe({ libelleNormalise: "SANS CATEGORIE", sens: "sortie" }, { categorieId: cat!.id, bienId: null }, u!.id);
    expect(classees).toBe(5);
    // La règle posée par le classement est retirée : seule la garde de l'import peut protéger le classement.
    await db.delete(regleCategorisation);

    const r = await importerClasseur(octets, c, true);
    expect(r.application).toEqual({ nouvelles: 0, misesAJour: 0, supprimees: 0, conservees: 0, categoriesModifiees: 0, biensModifies: 0 });
    const apres = await db.select().from(operation).where(eq(operation.libelleOrigine, "Sans catégorie"));
    expect(apres).toHaveLength(5);
    expect(apres.every((o) => o.etat === "sur" && o.categorieId === cat!.id)).toBe(true);
    await db.delete(utilisateur).where(eq(utilisateur.id, u!.id));
  });

  test("opérations du classeur restées à classer : les règles de classement leur sont appliquées", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const [cat] = await db.insert(categorie).values({ nom: "Par règle", nature: "divers" }).returning();
    await db.insert(regleCategorisation).values({ motif: "SANS CATEGORIE", categorieId: cat!.id, origine: "classement" });
    await importerClasseur(octets, await correspondancePour(lignes, octets), true);
    const ops = await db.select().from(operation).where(eq(operation.libelleOrigine, "Sans catégorie"));
    expect(ops).toHaveLength(5);
    expect(ops.every((o) => o.etat === "sur" && o.categorieId === cat!.id)).toBe(true);
  });

  test("opération corrigée à la main dont le montant change dans le classeur : conservée et signalée", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await importerClasseur(octets, c, true);
    const [loyer] = await db.select().from(operation).where(eq(operation.montantCentimes, 65001)).orderBy(asc(operation.dateOperation)).limit(1);
    await db.update(operation).set({ classeeManuellement: true }).where(eq(operation.id, loyer!.id));

    const modifiees = lignes.map((l) => (l.sous === "Loyer exemple" && l.annee === 2019 && l.mois === 1 ? { ...l, centimes: 65099 } : l));
    const octets2 = await fabriquer(modifiees);
    const r = await importerClasseur(octets2, await correspondancePour(modifiees, octets2), true);
    expect(r.application).toEqual({ nouvelles: 1, misesAJour: 0, supprimees: 0, conservees: 1, categoriesModifiees: 0, biensModifies: 0 });
    expect(await db.select().from(operation).where(eq(operation.id, loyer!.id))).toHaveLength(1);
    const audit = await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.import_classeur")).orderBy(asc(journalAudit.creeAt));
    expect(audit.at(-1)!.details).toMatchObject({ nouvelles: 1, supprimees: 0, conservees: 1, misesAJour: 0 });
  });

  test("ligne retirée du classeur → opération supprimée, sauf si elle a été corrigée à la main ; opérations « fichier » intactes", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await importerClasseur(octets, c, true);

    // Une opération de source « fichier » sur le même compte.
    const [joint] = await db.select().from(compteBancaire).where(eq(compteBancaire.libelle, "Compte joint"));
    const [ofx] = await db
      .insert(importFichier)
      .values({ sha256: "f".repeat(64), type: "ofx", compteId: joint!.id, debutAt: instantDuJour("2024-01-01"), finAt: instantDuJour("2024-01-31"), lues: 1, importees: 1, dejaConnues: 0, ecartees: 0, controle: "premier_import" })
      .returning();
    const [fichier] = await db
      .insert(operation)
      .values({ compteId: joint!.id, dateOperation: instantDuJour("2024-01-15"), precisionDate: "jour", montantCentimes: -1234, libelleOrigine: "CB Commerce Exemple", libelleNormalise: "CB COMMERCE EXEMPLE", etat: "a_classer", source: "fichier", importId: ofx!.id, empreinte: "e".repeat(64) })
      .returning();

    // Deux lignes retirées : la première a été corrigée à la main entre-temps, pas la seconde.
    const [virement] = await db.select().from(operation).where(eq(operation.libelleOrigine, "Virement exemple"));
    await db.update(operation).set({ classeeManuellement: true }).where(eq(operation.id, virement!.id));
    const retirees = lignes.filter((l) => l.sous !== "Virement exemple" && l.sous !== "Variante d'écriture");
    const octets2 = await fabriquer(retirees);
    const c2 = await correspondancePour(retirees, octets2);
    await importerClasseur(octets2, c2, true);

    expect(await db.select().from(operation).where(eq(operation.libelleOrigine, "Variante d'écriture"))).toHaveLength(0);
    expect(await db.select().from(operation).where(eq(operation.id, virement!.id))).toHaveLength(1);
    const [fichierApres] = await db.select().from(operation).where(eq(operation.id, fichier!.id));
    expect(fichierApres).toEqual(fichier);
    expect(await nombreOperations()).toBe(attendues(retirees).length + 2); // + l'opération corrigée gardée, + « fichier »

    // Les opérations du classeur pointent vers le dernier import.
    const [dernier] = await db.select().from(importFichier).where(eq(importFichier.type, "classeur")).orderBy(sql`${importFichier.creeAt} desc`).limit(1);
    const importIds = await db.selectDistinct({ id: operation.importId }).from(operation).where(and(eq(operation.source, "classeur")));
    expect(importIds).toEqual([{ id: dernier!.id }]);
    const audit = await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.import_classeur")).orderBy(asc(journalAudit.creeAt));
    expect(audit.at(-1)!.details).toMatchObject({ supprimees: 1 });
  });
});

/** Une opération de source « fichier » (relevé bancaire) datée du jour donné, sur un compte créé pour l'occasion. */
async function operationDeReleve(jour: string, libelleCompte = "Compte relevé exemple"): Promise<void> {
  const [compte] = await db
    .insert(compteBancaire)
    .values({ banque: "Banque Exemple", libelle: libelleCompte, titulaire: "commun", type: "courant", identifiantOfx: `20000:${libelleCompte}`, suiviDepuis: instantDuJour("2023-01-01") })
    .returning({ id: compteBancaire.id });
  const [ofx] = await db
    .insert(importFichier)
    .values({ sha256: `releve-${libelleCompte}-${jour}`, type: "ofx", compteId: compte!.id, debutAt: instantDuJour(jour), finAt: instantDuJour(jour), lues: 1, importees: 1, dejaConnues: 0, ecartees: 0, controle: "premier_import" })
    .returning({ id: importFichier.id });
  await db.insert(operation).values({
    compteId: compte!.id,
    dateOperation: instantDuJour(jour),
    precisionDate: "jour",
    montantCentimes: -4321,
    libelleOrigine: "CB Commerce Exemple",
    libelleNormalise: "CB COMMERCE EXEMPLE",
    etat: "a_classer",
    source: "fichier",
    importId: ofx!.id,
    empreinte: `releve-${libelleCompte}-${jour}`,
  });
}

describe("I-3 : relevés d'avant 2024 déjà en base", () => {
  test("appliquer refuse, en donnant le nombre d'opérations et de comptes (ni libellé ni montant) ; rien n'est écrit", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await operationDeReleve("2023-06-15", "Relevé un");
    await operationDeReleve("2023-11-02", "Relevé deux");
    await operationDeReleve("2024-01-01", "Relevé trois"); // le jour de la bascule ne compte pas
    const erreur = await importerClasseur(octets, c, true).catch((e: unknown) => e);
    expect(erreur).toBeInstanceOf(ErreurClasseur);
    expect((erreur as Error).message).toBe(
      "Refusé : 2 opérations de relevés bancaires sont datées d'avant 2024, sur 2 comptes : le classeur compterait ces mois " +
        "une seconde fois. Réparez d'abord le rattachement (docs/exploitation.md, « Réparer un rattachement de relevé »), " +
        "ou, si ces comptes ne sont pas dans le classeur, relancez avec --malgre-releves-avant-2024.",
    );
    expect((erreur as Error).message).not.toMatch(/Relevé|43,21|4321|COMMERCE/);
    expect(await db.select().from(operation).where(eq(operation.source, "classeur"))).toHaveLength(0);
  });

  test("à blanc : le même constat figure dans le compte rendu ; avec l'option explicite, l'import passe", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await operationDeReleve("2023-06-15");
    expect((await importerClasseur(octets, c, false)).relevesAvantBascule).toEqual({ operations: 1, comptes: 1 });
    const r = await importerClasseur(octets, c, true, { malgreRelevesAvantBascule: true });
    expect(r.application!.nouvelles).toBe(attendues(lignes).length);
  });

  test("aucun relevé d'avant 2024 : rien à signaler", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    await operationDeReleve("2024-03-01");
    expect((await importerClasseur(octets, await correspondancePour(lignes, octets), false)).relevesAvantBascule).toEqual({ operations: 0, comptes: 0 });
  });
});

describe("I-4 : la relance corrige la nature des catégories et le type des biens", () => {
  test("nature corrigée dans la correspondance : la catégorie change de nature à la relance, compté", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await importerClasseur(octets, c, true);
    c.categories["XX - Bien Divers"] = { decision: "valide", categorie: "Divers exemple", nature: "vie_courante", bien: null };
    const r = await importerClasseur(octets, c, true);
    expect(r.application).toMatchObject({ categoriesModifiees: 1, biensModifies: 0 });
    const [divers] = await db.select().from(categorie).where(eq(categorie.nom, "Divers exemple"));
    expect(divers!.nature).toBe("vie_courante");
    // Relancer sans changement ne modifie plus rien.
    expect((await importerClasseur(octets, c, true)).application).toMatchObject({ categoriesModifiees: 0 });
  });

  test("une catégorie existante (créée dans l'appli) prend la nature donnée par la correspondance", async () => {
    await db.insert(categorie).values({ nom: "Chessy charges", nature: "divers" });
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const r = await importerClasseur(octets, await correspondancePour(lignes, octets), true);
    expect(r.application).toMatchObject({ categoriesModifiees: 1 });
    expect((await db.select().from(categorie).where(eq(categorie.nom, "Chessy charges")))[0]!.nature).toBe("charge");
  });

  test("deux natures pour un même nom de catégorie : refusé, le message nomme la catégorie ; rien n'est écrit", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    c.categories["jm - chessy  charges"] = { decision: "valide", categorie: "Chessy charges", nature: "travaux", bien: "Chessy" };
    await expect(importerClasseur(octets, c, false)).rejects.toThrow(
      "La catégorie « Chessy charges » reçoit deux natures différentes dans le fichier de correspondance : une seule est permise.",
    );
    await expect(importerClasseur(octets, c, true)).rejects.toThrow(ErreurClasseur);
    expect(await nombreOperations()).toBe(0);
  });

  test("la catégorie « Transfert interne » garde toujours sa nature : une autre nature est refusée", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    c.categories["Transfert interne"] = { decision: "valide", categorie: "Transfert interne", nature: "divers", bien: null };
    await expect(importerClasseur(octets, c, true)).rejects.toThrow("La catégorie « Transfert interne » garde sa nature");
  });

  test("type d'un bien donné dans la section « biens » : posé à la création, corrigé à la relance, compté", async () => {
    const lignes = grandLivre();
    const octets = await fabriquer(lignes);
    const c = await correspondancePour(lignes, octets);
    await importerClasseur(octets, c, true);
    expect((await db.select().from(bien).where(eq(bien.nom, "Chessy")))[0]!.type).toBe("locatif");
    const r = await importerClasseur(octets, { ...c, biens: { Chessy: "residence_principale" } }, true);
    expect(r.application).toMatchObject({ biensModifies: 1, categoriesModifiees: 0 });
    expect((await db.select().from(bien).where(eq(bien.nom, "Chessy")))[0]!.type).toBe("residence_principale");
    expect((await importerClasseur(octets, { ...c, biens: { Chessy: "residence_principale" } }, true)).application).toMatchObject({ biensModifies: 0 });
  });
});
