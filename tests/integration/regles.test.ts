// Tests d'intégration des règles de classement : application (égalité du libellé, ordre des sortes de règles,
// bornes), classement par groupe, identité des règles (simultanéité), reclassement manuel (Review Focus 4, règle qui
// gagne), opérations sans libellé, regroupement des opérations à classer et volume (5 000 opérations).
// Données fabriquées : banque « Banque Exemple », libellés inventés, adresses @exemple.test.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { instantDuJour, normaliserLibelle } from "@/lib/comptes/libelle";
import { appliquerRegles, classerGroupe, groupesAClasser, poserEtAppliquerRegle, reclasserOperation, type Cible } from "@/lib/comptes/regles";
import { db } from "@/lib/db";
import { bien, categorie, compteBancaire, credit, importFichier, journalAudit, operation, regleCategorisation, utilisateur } from "@/lib/db/schema";

let uid: string;
const LIBELLE_CREDIT = "Prêt Exemple règles";
let compteA: string;
let compteB: string;
let importId: string;
let catX: string;
let catY: string;
let bienId: string;

async function creerCategorie(nom: string): Promise<string> {
  await db.insert(categorie).values({ nom, nature: "charge" }).onConflictDoNothing();
  const [c] = await db.select().from(categorie).where(eq(categorie.nom, nom));
  return c!.id;
}

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(regleCategorisation);
  await db.delete(credit).where(eq(credit.libelle, LIBELLE_CREDIT));
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  await db.delete(utilisateur).where(eq(utilisateur.email, "regles@exemple.test"));
  const [u] = await db.insert(utilisateur).values({ email: "regles@exemple.test", nomAffiche: "Règles", hashMdp: "x" }).returning({ id: utilisateur.id });
  uid = u!.id;
  const comptes = await db
    .insert(compteBancaire)
    .values(
      ["A", "B"].map((l) => ({ banque: "Banque Exemple", libelle: `Compte ${l}`, titulaire: "commun" as const, type: "courant" as const, suiviDepuis: instantDuJour("2024-01-01") })),
    )
    .returning({ id: compteBancaire.id, libelle: compteBancaire.libelle });
  compteA = comptes.find((c) => c.libelle === "Compte A")!.id;
  compteB = comptes.find((c) => c.libelle === "Compte B")!.id;
  const [imp] = await db
    .insert(importFichier)
    .values({ sha256: randomUUID(), type: "ofx", compteId: compteA, debutAt: new Date(), finAt: new Date(), lues: 0, importees: 0, dejaConnues: 0, ecartees: 0, controle: "non_controle" })
    .returning({ id: importFichier.id });
  importId = imp!.id;
  catX = await creerCategorie("Test règles X");
  catY = await creerCategorie("Test règles Y");
  bienId = (await db.select().from(bien).where(eq(bien.nom, "BCR")))[0]!.id;
});

type Op = { compte?: string; jour?: string; montant: number; libelle: string; etat?: "sur" | "a_classer" };
async function ajouter(ops: Op[]): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < ops.length; i += 1000) {
    const lot = ops.slice(i, i + 1000).map((o) => ({
      compteId: o.compte ?? compteA,
      dateOperation: instantDuJour(o.jour ?? "2024-03-10"),
      precisionDate: "jour" as const,
      montantCentimes: o.montant,
      libelleOrigine: o.libelle,
      libelleNormalise: normaliserLibelle(o.libelle),
      etat: o.etat ?? ("a_classer" as const),
      source: "fichier" as const,
      importId,
      empreinte: randomUUID(),
    }));
    ids.push(...(await db.insert(operation).values(lot).returning({ id: operation.id })).map((r) => r.id));
  }
  return ids;
}
const lire = async (id: string) => (await db.select().from(operation).where(eq(operation.id, id)))[0]!;
const cible = (categorieId: string, bienIdVal: string | null = null): Cible => ({ categorieId, bienId: bienIdVal });
async function regle(motif: string, categorieId: string, extra: Partial<typeof regleCategorisation.$inferInsert> = {}) {
  await db.insert(regleCategorisation).values({ motif, compteId: compteA, sens: "sortie", categorieId, origine: "classement", ...extra });
}

describe("classement par groupe", () => {
  test("36 opérations classées en un appel : 1 règle ; une nouvelle opération importée ensuite arrive `sur`", async () => {
    const ids = await ajouter(Array.from({ length: 36 }, (_, i) => ({ montant: -1000 - i, libelle: `PRLV Électricité Exemple ${i}`, jour: "2024-03-10" })));
    const n = await classerGroupe({ libelleNormalise: "PRLV ELECTRICITE EXEMPLE", sens: "sortie" }, cible(catX, bienId), uid);
    expect(n).toBe(36);
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({ motif: "PRLV ELECTRICITE EXEMPLE", sens: "sortie", origine: "classement", categorieId: catX, bienId, compteId: null });
    for (const id of ids) expect(await lire(id)).toMatchObject({ etat: "sur", categorieId: catX, bienId });

    const [nouvelle] = await ajouter([{ montant: -4242, libelle: "PRLV Électricité Exemple 99", jour: "2024-04-10" }]);
    expect(await appliquerRegles([nouvelle!])).toBe(1);
    expect(await lire(nouvelle!)).toMatchObject({ etat: "sur", categorieId: catX, bienId });
  });

  test("le journal d'audit ne contient que des compteurs (ni libellé ni montant)", async () => {
    await ajouter([{ montant: -1234, libelle: "Prlv Secret Exemple" }]);
    await classerGroupe({ libelleNormalise: "PRLV SECRET EXEMPLE", sens: "sortie" }, cible(catX), uid);
    const [a] = await db.select().from(journalAudit).where(and(eq(journalAudit.action, "comptes.classement"), eq(journalAudit.utilisateurId, uid)));
    expect(a!.details).toEqual({ operations: 1, reglesCreees: 1, reglesMisesAJour: 0 });
    expect(JSON.stringify(a)).not.toMatch(/SECRET|1234/i);
  });

  test("règle identique de même cible : pas de doublon ; de cible différente : mise à jour, opérations `sur` intactes", async () => {
    const [premiere] = await ajouter([{ montant: -500, libelle: "Abonnement Exemple" }]);
    await classerGroupe({ libelleNormalise: "ABONNEMENT EXEMPLE", sens: "sortie" }, cible(catX), uid);
    const [deuxieme] = await ajouter([{ montant: -500, libelle: "Abonnement Exemple", jour: "2024-04-10" }]);
    await classerGroupe({ libelleNormalise: "ABONNEMENT EXEMPLE", sens: "sortie" }, cible(catX), uid);
    expect(await db.select().from(regleCategorisation)).toHaveLength(1);
    expect((await lire(deuxieme!)).categorieId).toBe(catX);

    const [troisieme] = await ajouter([{ montant: -500, libelle: "Abonnement Exemple", jour: "2024-05-10" }]);
    await classerGroupe({ libelleNormalise: "ABONNEMENT EXEMPLE", sens: "sortie" }, cible(catY), uid);
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]!.categorieId).toBe(catY);
    expect((await lire(troisieme!)).categorieId).toBe(catY);
    expect((await lire(premiere!)).categorieId).toBe(catX); // déjà `sur` : jamais modifiée
  });

  test("un groupe classé sur le compte A classe aussi une nouvelle opération de même libellé sur le compte B", async () => {
    await ajouter([{ montant: -800, libelle: "Salle de sport Exemple" }]);
    await classerGroupe({ libelleNormalise: "SALLE DE SPORT EXEMPLE", sens: "sortie" }, cible(catX), uid);
    const [surB] = await ajouter([{ compte: compteB, montant: -800, libelle: "Salle de sport Exemple", jour: "2024-04-10" }]);
    expect(await appliquerRegles([surB!])).toBe(1);
    expect(await lire(surB!)).toMatchObject({ etat: "sur", categorieId: catX });
  });

});

describe("application des règles", () => {
  test("deux règles de même rang qui se recouvrent, cibles différentes : l'opération reste `a_classer`", async () => {
    // Deux fourchettes qui se chevauchent : même rang (montant), aucune ne l'emporte.
    await regle("LOYER", catX, { montantMinCentimes: 40_000, montantMaxCentimes: 60_000 });
    await regle("LOYER", catY, { montantMinCentimes: 50_000, montantMaxCentimes: 70_000 });
    const [id] = await ajouter([{ montant: -50000, libelle: "Loyer" }]);
    expect(await appliquerRegles([id!])).toBe(0);
    expect(await lire(id!)).toMatchObject({ etat: "a_classer", categorieId: null });
  });

  test("une règle avec compte l'emporte sur une règle sans compte pour le même motif", async () => {
    await regle("LOYER", catX, { compteId: null });
    await regle("LOYER", catY, { compteId: compteA });
    const [surA, surB] = await ajouter([
      { montant: -100, libelle: "Loyer" },
      { compte: compteB, montant: -100, libelle: "Loyer" },
    ]);
    await appliquerRegles([surA!, surB!]);
    expect((await lire(surA!)).categorieId).toBe(catY);
    expect((await lire(surB!)).categorieId).toBe(catX);
  });

  test("déduplication : une règle sans compte déjà posée n'est pas dupliquée (null = null)", async () => {
    await ajouter([{ montant: -100, libelle: "Mutuelle Exemple" }]);
    await classerGroupe({ libelleNormalise: "MUTUELLE EXEMPLE", sens: "sortie" }, cible(catX), uid);
    await ajouter([{ montant: -100, libelle: "Mutuelle Exemple", jour: "2024-05-10" }]);
    await classerGroupe({ libelleNormalise: "MUTUELLE EXEMPLE", sens: "sortie" }, cible(catX), uid);
    expect(await db.select().from(regleCategorisation)).toHaveLength(1);
  });

  test("deux règles de même rang qui se recouvrent, même cible : classée", async () => {
    await regle("LOYER", catX, { montantMinCentimes: 40_000, montantMaxCentimes: 60_000 });
    await regle("LOYER", catX, { montantMinCentimes: 50_000, montantMaxCentimes: 70_000 });
    const [id] = await ajouter([{ montant: -50000, libelle: "Loyer" }]);
    expect(await appliquerRegles([id!])).toBe(1);
  });

  test("la règle à fourchette de montant l'emporte sur son montant (bornes incluses, valeur absolue)", async () => {
    await regle("LOYER EXEMPLE", catY);
    await regle("LOYER EXEMPLE", catX, { montantMinCentimes: 60000, montantMaxCentimes: 70000 });
    const [borneBasse, borneHaute, dehors] = await ajouter([
      { montant: -60000, libelle: "Loyer Exemple" },
      { montant: -70000, libelle: "Loyer Exemple" },
      { montant: -70001, libelle: "Loyer Exemple" },
    ]);
    await appliquerRegles([borneBasse!, borneHaute!, dehors!]);
    expect((await lire(borneBasse!)).categorieId).toBe(catX);
    expect((await lire(borneHaute!)).categorieId).toBe(catX);
    expect((await lire(dehors!)).categorieId).toBe(catY);
  });

  test("une règle ne s'applique ni à un autre compte ni à l'autre sens", async () => {
    await regle("LOYER", catX);
    const [autreCompte, entree] = await ajouter([
      { compte: compteB, montant: -100, libelle: "Loyer" },
      { montant: 100, libelle: "Loyer" },
    ]);
    expect(await appliquerRegles([autreCompte!, entree!])).toBe(0);
  });

  test("une opération déjà `sur` n'est jamais modifiée", async () => {
    const [id] = await ajouter([{ montant: -100, libelle: "Loyer", etat: "sur" }]);
    await regle("LOYER", catX);
    expect(await appliquerRegles([id!])).toBe(0);
    expect((await lire(id!)).categorieId).toBeNull();
  });
});

describe("reclassement manuel", () => {
  test("Review Focus 4 : opération reclassée à la main puis règle contraire créée → inchangée", async () => {
    const [id] = await ajouter([{ montant: -900, libelle: "Pharmacie Exemple" }]);
    expect(await reclasserOperation(id!, cible(catX), false, uid)).toBe(1);
    expect(await lire(id!)).toMatchObject({ etat: "sur", categorieId: catX, classeeManuellement: true });
    await regle("PHARMACIE EXEMPLE", catY);
    expect(await appliquerRegles([id!])).toBe(0);
    expect((await lire(id!)).categorieId).toBe(catX);
  });

  test("reclasser une opération déjà `sur` fonctionne, avec règle pour les semblables `a_classer` de tous les comptes", async () => {
    const [deja, semblable, autreCompte] = await ajouter([
      { montant: -900, libelle: "Pharmacie Exemple 1", etat: "sur" },
      { montant: -450, libelle: "Pharmacie Exemple 2" },
      { compte: compteB, montant: -450, libelle: "Pharmacie Exemple 3" },
    ]);
    const n = await reclasserOperation(deja!, cible(catY), true, uid);
    expect(n).toBe(3);
    expect(await lire(deja!)).toMatchObject({ etat: "sur", categorieId: catY, classeeManuellement: true });
    expect(await lire(semblable!)).toMatchObject({ etat: "sur", categorieId: catY, classeeManuellement: false });
    expect((await lire(autreCompte!)).categorieId).toBe(catY); // la règle vaut pour tous les comptes
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({ origine: "correction", motif: "PHARMACIE EXEMPLE", sens: "sortie", compteId: null });
  });

  /** Crédit fabriqué, rattaché à des opérations : `reclasserOperation` ne doit y toucher que si on le lui demande. */
  async function creerCredit(): Promise<string> {
    const [c] = await db
      .insert(credit)
      .values({
        libelle: LIBELLE_CREDIT,
        banque: "Banque Exemple",
        capitalCentimes: 10_000_000,
        tauxPcm: 1350,
        dureeMois: 240,
        debutAt: instantDuJour("2020-01-01"),
        mensualiteCentimes: 85_000,
        etat: "valide",
      })
      .returning({ id: credit.id });
    return c!.id;
  }

  test("sans creditId dans la cible, l'opération garde son crédit", async () => {
    const creditId = await creerCredit();
    const [id] = await ajouter([{ montant: -90_000, libelle: "ECH Prêt Exemple", etat: "sur" }]);
    await db.update(operation).set({ categorieId: catX, creditId }).where(eq(operation.id, id!));
    expect(await reclasserOperation(id!, cible(catY, bienId), false, uid)).toBe(1);
    expect(await lire(id!)).toMatchObject({ categorieId: catY, bienId, creditId, etat: "sur", classeeManuellement: true });
  });

  test("règle des semblables : elle reprend le crédit de l'opération et n'efface pas celui d'une règle existante", async () => {
    const creditId = await creerCredit();
    const [ech, suivante] = await ajouter([
      { montant: -90_000, libelle: "ECH Prêt Exemple", etat: "sur" },
      { montant: -90_000, libelle: "ECH Prêt Exemple", jour: "2024-04-10" },
    ]);
    await db.update(operation).set({ categorieId: catX, creditId }).where(eq(operation.id, ech!));
    // Règle qui rattache les mensualités à leur crédit, déjà posée.
    await db.insert(regleCategorisation).values({ motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", categorieId: catX, creditId, origine: "classement" });
    expect(await reclasserOperation(ech!, cible(catX, bienId), true, uid)).toBe(2);
    expect(await lire(ech!)).toMatchObject({ creditId, bienId });
    expect(await lire(suivante!)).toMatchObject({ etat: "sur", categorieId: catX, bienId, creditId });
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({ categorieId: catX, bienId, creditId });
  });

  test("creditId explicitement null : le crédit est retiré", async () => {
    const creditId = await creerCredit();
    const [id] = await ajouter([{ montant: -90_000, libelle: "ECH Prêt Exemple", etat: "sur" }]);
    await db.update(operation).set({ categorieId: catX, creditId }).where(eq(operation.id, id!));
    expect(await reclasserOperation(id!, { categorieId: catY, bienId: null, creditId: null }, false, uid)).toBe(1);
    expect(await lire(id!)).toMatchObject({ categorieId: catY, creditId: null });
  });

  test("creditId donné (choisi dans le formulaire) : posé sur l'opération et sur la règle des semblables", async () => {
    const creditId = await creerCredit();
    const [id, semblable] = await ajouter([
      { montant: -90_000, libelle: "ECH Prêt Exemple", etat: "sur" },
      { montant: -90_000, libelle: "ECH Prêt Exemple", jour: "2024-04-10" },
    ]);
    await db.update(operation).set({ categorieId: catX }).where(eq(operation.id, id!));
    expect(await reclasserOperation(id!, { categorieId: catX, bienId, creditId }, true, uid)).toBe(2);
    expect(await lire(id!)).toMatchObject({ categorieId: catX, bienId, creditId });
    expect(await lire(semblable!)).toMatchObject({ etat: "sur", categorieId: catX, bienId, creditId });
    expect((await db.select().from(regleCategorisation))[0]).toMatchObject({ categorieId: catX, bienId, creditId });
  });

  test("opération inconnue : 0, rien n'est créé", async () => {
    expect(await reclasserOperation(randomUUID(), cible(catX), true, uid)).toBe(0);
    expect(await db.select().from(regleCategorisation)).toHaveLength(0);
  });
});

describe("règle avec un montant exact", () => {
  test("coexiste avec la règle sans montant du même motif, l'emporte sur son montant, ne la remplace jamais", async () => {
    const poser = (montantCentimes: number | undefined, categorieId: string) =>
      db.transaction((tx) =>
        poserEtAppliquerRegle(tx, { motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", cible: cible(categorieId), origine: "classement", ...(montantCentimes === undefined ? {} : { montantCentimes }) }),
      );
    expect((await poser(undefined, catX)).regle).toBe("creee");
    expect((await poser(90_000, catY)).regle).toBe("creee");
    // Reposer chacune ne touche que la sienne.
    expect((await poser(90_000, catY)).regle).toBe("inchangee");
    expect((await poser(undefined, catX)).regle).toBe("inchangee");
    const regles = await db.select().from(regleCategorisation).orderBy(regleCategorisation.creeAt);
    expect(regles.map((r) => [r.categorieId, r.montantMinCentimes, r.montantMaxCentimes])).toEqual([
      [catX, null, null],
      [catY, 90_000, 90_000],
    ]);
    const [deCeMontant, autreMontant] = await ajouter([
      { montant: -90_000, libelle: "ECH PRET 1 EXEMPLE" },
      { montant: -90_001, libelle: "ECH PRET 2 EXEMPLE" },
    ]);
    expect(await appliquerRegles([deCeMontant!, autreMontant!])).toBe(2);
    expect((await lire(deCeMontant!)).categorieId).toBe(catY);
    expect((await lire(autreMontant!)).categorieId).toBe(catX);
  });

  test("posée dans une transaction, elle ne classe que les opérations à classer de son montant", async () => {
    const [ok, non] = await ajouter([
      { montant: -5_000, libelle: "PRLV MONTANT EXEMPLE" },
      { montant: -6_000, libelle: "PRLV MONTANT EXEMPLE" },
    ]);
    const r = await db.transaction((tx) =>
      poserEtAppliquerRegle(tx, { motif: "PRLV MONTANT EXEMPLE", compteId: null, sens: "sortie", montantCentimes: 5_000, cible: cible(catX), origine: "classement" }),
    );
    expect(r).toEqual({ regle: "creee", classees: 1 });
    expect(await lire(ok!)).toMatchObject({ etat: "sur", categorieId: catX });
    expect(await lire(non!)).toMatchObject({ etat: "a_classer" });
  });
});

describe("groupesAClasser", () => {
  test("triés par nombre décroissant, sens séparés, `sur` exclus, libellés vides en un groupe par sens", async () => {
    await ajouter([
      { montant: -100, libelle: "Cantine Exemple", jour: "2024-01-05" },
      { montant: -300, libelle: "Cantine Exemple", jour: "2024-02-05" },
      { montant: 250, libelle: "Cantine Exemple", jour: "2024-03-05" },
      { montant: -10, libelle: "Boulangerie Exemple" },
      { montant: -10, libelle: "Boulangerie Exemple" },
      { montant: -10, libelle: "Boulangerie Exemple" },
      { montant: -10, libelle: "Boulangerie Exemple", etat: "sur" },
      { montant: -10, libelle: "98765" },
    ]);
    const g = await groupesAClasser();
    expect(g.map((x) => [x.libelleNormalise, x.sens, x.nombre])).toEqual([
      ["BOULANGERIE EXEMPLE", "sortie", 3],
      ["CANTINE EXEMPLE", "sortie", 2],
      ["", "sortie", 1],
      ["CANTINE EXEMPLE", "entree", 1],
    ]);
    const cantine = g[1]!;
    expect(cantine.totalCentimes).toBe(-400);
    expect(cantine.premier).toEqual(instantDuJour("2024-01-05"));
    expect(cantine.dernier).toEqual(instantDuJour("2024-02-05"));
    expect(cantine.exemple).toBe("Cantine Exemple");
  });
});

describe("volume", () => {
  test("5 000 opérations : application des règles et regroupement sans requête par opération", async () => {
    await regle("COMMERCE EXEMPLE", catX);
    const ids = await ajouter(Array.from({ length: 5000 }, (_, i) => ({ montant: -100 - i, libelle: `Commerce Exemple ${i % 50}` })));
    const debut = Date.now();
    expect(await appliquerRegles(ids)).toBe(5000);
    expect(Date.now() - debut).toBeLessThan(10_000);
    await ajouter(Array.from({ length: 5000 }, (_, i) => ({ montant: -5 - i, libelle: `Autre Exemple ${i % 7} ${"x".repeat(i % 3)}` })));
    const g0 = Date.now();
    expect((await groupesAClasser()).length).toBeGreaterThan(0);
    expect(Date.now() - g0).toBeLessThan(5_000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Revue finale du Bloc 2a : C-1 (égalité du libellé), I-1 (identité des règles), I-2 (ordre total), mineurs 4, 5, 14.
// ---------------------------------------------------------------------------------------------------------------

describe("C-1 : une règle correspond par égalité du libellé normalisé", () => {
  test("classer le groupe « EAU » ne classe que lui, ni « CB BUREAU VALLEE » ni « CHATEAU » ni « NOUVEAU MONDE »", async () => {
    const [eau, bureau, chateau, nouveau] = await ajouter([
      { montant: -3000, libelle: "Eau" },
      { montant: -4500, libelle: "CB BUREAU VALLEE EXEMPLE" },
      { montant: -12000, libelle: "CB CHATEAU EXEMPLE" },
      { compte: compteB, montant: -999, libelle: "PRLV SEPA NOUVEAU MONDE EXEMPLE" },
    ]);
    expect(await classerGroupe({ libelleNormalise: "EAU", sens: "sortie" }, cible(catX), uid)).toBe(1);
    expect(await lire(eau!)).toMatchObject({ etat: "sur", categorieId: catX });
    for (const id of [bureau!, chateau!, nouveau!]) expect(await lire(id)).toMatchObject({ etat: "a_classer", categorieId: null });
    // La règle posée ne prend pas non plus les opérations suivantes qui contiennent ces lettres.
    const [suivante] = await ajouter([{ montant: -700, libelle: "CB EAUX MINERALES EXEMPLE", jour: "2024-04-10" }]);
    expect(await appliquerRegles([suivante!])).toBe(0);
  });

  test("une règle ne s'applique pas à un libellé qui la contient sans lui être égal", async () => {
    await regle("LOYER", catX);
    const [egal, contenant] = await ajouter([
      { montant: -100, libelle: "Loyer" },
      { montant: -100, libelle: "Loyer Exemple" },
    ]);
    expect(await appliquerRegles([egal!, contenant!])).toBe(1);
    expect((await lire(egal!)).categorieId).toBe(catX);
    expect(await lire(contenant!)).toMatchObject({ etat: "a_classer", categorieId: null });
  });

  test("classer un groupe classe exactement le groupe affiché, même si une règle de compte existe pour ce libellé", async () => {
    // Règle de compte (virement) posée sur A pour ce libellé ; le groupe affiché contient une opération de A et une de B.
    await regle("ABONNEMENT EXEMPLE", catY, { compteId: compteA });
    const [surA, surB] = await ajouter([
      { montant: -500, libelle: "Abonnement Exemple" },
      { compte: compteB, montant: -500, libelle: "Abonnement Exemple" },
    ]);
    expect(await classerGroupe({ libelleNormalise: "ABONNEMENT EXEMPLE", sens: "sortie" }, cible(catX), uid)).toBe(2);
    expect((await lire(surA!)).categorieId).toBe(catX);
    expect((await lire(surB!)).categorieId).toBe(catX);
  });
});

describe("I-1 : identité d'une règle", () => {
  test("deux classements simultanés du même groupe, cibles différentes : une seule règle, et les opérations la suivent", async () => {
    for (let essai = 0; essai < 5; essai++) {
      await db.delete(operation);
      await db.delete(regleCategorisation);
      await ajouter(Array.from({ length: 200 }, (_, i) => ({ montant: -100 - i, libelle: `Cotisation Exemple ${i}` })));
      const g = { libelleNormalise: "COTISATION EXEMPLE", sens: "sortie" as const };
      const resultats = await Promise.all([classerGroupe(g, cible(catX), uid), classerGroupe(g, cible(catY), uid)]);
      // L'un classe tout le groupe, l'autre ne trouve plus rien à classer (« déjà classé » est alors vrai).
      expect([...resultats].sort((a, b) => a - b)).toEqual([0, 200]);
      const regles = await db.select().from(regleCategorisation);
      expect(regles).toHaveLength(1);
      const ops = await db.select({ categorieId: operation.categorieId, etat: operation.etat }).from(operation);
      expect(new Set(ops.map((o) => `${o.etat}|${o.categorieId}`))).toEqual(new Set([`sur|${regles[0]!.categorieId}`]));
      // Une nouvelle opération du même libellé est classée (aucune contradiction).
      const [nouvelle] = await ajouter([{ montant: -42, libelle: "Cotisation Exemple 999", jour: "2024-04-10" }]);
      expect(await appliquerRegles([nouvelle!])).toBe(1);
    }
  });

  test("deux poses simultanées de la même règle dans deux transactions : une seule règle (upsert)", async () => {
    const poser = (categorieId: string) =>
      db.transaction((tx) =>
        poserEtAppliquerRegle(tx, { motif: "PRLV DOUBLE EXEMPLE", compteId: null, sens: "sortie", cible: cible(categorieId), origine: "classement" }),
      );
    const issues = await Promise.all([poser(catX), poser(catY), poser(catX), poser(catY)]);
    expect(issues.filter((i) => i.regle === "creee")).toHaveLength(1);
    expect(await db.select().from(regleCategorisation)).toHaveLength(1);
  });

  test("la base refuse deux règles de même identité, conditions absentes comprises", async () => {
    await regle("MUTUELLE EXEMPLE", catX, { compteId: null, sens: null });
    await expect(regle("MUTUELLE EXEMPLE", catY, { compteId: null, sens: null })).rejects.toThrow();
  });

  test("« déjà classé » : 0 seulement quand plus aucune opération du groupe n'est à classer", async () => {
    await ajouter([{ montant: -100, libelle: "Pressing Exemple" }]);
    expect(await classerGroupe({ libelleNormalise: "PRESSING EXEMPLE", sens: "sortie" }, cible(catX), uid)).toBe(1);
    expect(await classerGroupe({ libelleNormalise: "PRESSING EXEMPLE", sens: "sortie" }, cible(catY), uid)).toBe(0);
    // Rien n'a changé : ni l'opération ni la règle.
    expect((await db.select().from(regleCategorisation))[0]!.categorieId).toBe(catX);
  });
});

describe("I-2 : ordre total des règles d'un même libellé (montant exact, puis compte, puis générale)", () => {
  const LIBELLE = "Prlv Ordre Exemple";
  const MOTIF = "PRLV ORDRE EXEMPLE";
  // Conditions d'une sorte de règle, lues au moment du test (les comptes sont recréés avant chaque test).
  type Sorte = () => Partial<typeof regleCategorisation.$inferInsert>;
  async function classeePar(regles: [string, Sorte][], op: Op): Promise<string | null> {
    for (const [categorieId, sorte] of regles) await regle(MOTIF, categorieId, sorte());
    const [id] = await ajouter([op]);
    await appliquerRegles([id!]);
    return (await lire(id!)).categorieId;
  }
  const auMontant: Sorte = () => ({ compteId: null, montantMinCentimes: 7_000, montantMaxCentimes: 7_000 });
  const duCompte: Sorte = () => ({ compteId: compteA });
  const generale: Sorte = () => ({ compteId: null });

  // Chaque paire, dans les deux ordres d'insertion : la gagnante reçoit catX, la perdante catY.
  test.each([
    ["montant exact contre compte", auMontant, duCompte],
    ["montant exact contre générale", auMontant, generale],
    ["compte contre générale", duCompte, generale],
  ] as const)("%s : la première gagne, quel que soit l'ordre de création", async (_nom, gagnante, perdante) => {
    expect(await classeePar([[catX, gagnante], [catY, perdante]], { montant: -7_000, libelle: LIBELLE })).toBe(catX);
    await db.delete(regleCategorisation);
    expect(await classeePar([[catY, perdante], [catX, gagnante]], { montant: -7_000, libelle: LIBELLE })).toBe(catX);
  });

  test("sur un autre compte, la règle d'un compte ne s'applique pas : la générale classe", async () => {
    expect(await classeePar([[catX, duCompte], [catY, generale]], { montant: -1, libelle: LIBELLE })).toBe(catX);
    const [surB] = await ajouter([{ compte: compteB, montant: -1, libelle: LIBELLE }]);
    await appliquerRegles([surB!]);
    expect((await lire(surB!)).categorieId).toBe(catY);
  });

  test("hors de sa fourchette, la règle au montant ne s'applique pas : la règle du compte classe", async () => {
    expect(await classeePar([[catX, auMontant], [catY, duCompte]], { montant: -7_001, libelle: LIBELLE })).toBe(catY);
  });
});

describe("I-2 : « pour les semblables » corrige la règle qui gagne", () => {
  test("règle de compte (virement) gagnante : c'est elle qui est corrigée, et les suivantes de ce compte suivent", async () => {
    await regle("VIR SEPA LOYER EXEMPLE", catY, { compteId: compteA }); // posée par un virement confirmé
    const [classee, semblable] = await ajouter([
      { montant: -65_000, libelle: "VIR SEPA LOYER EXEMPLE", etat: "sur" },
      { montant: -65_000, libelle: "VIR SEPA LOYER EXEMPLE", jour: "2024-04-10" },
    ]);
    // Simule l'opération classée par la règle du compte, puis remise à classer par le geste de l'utilisateur.
    await db.update(operation).set({ categorieId: catY }).where(eq(operation.id, classee!));
    expect(await reclasserOperation(classee!, cible(catX), true, uid)).toBe(2);
    expect((await lire(semblable!)).categorieId).toBe(catX);
    const regles = await db.select().from(regleCategorisation);
    expect(regles).toHaveLength(1);
    expect(regles[0]).toMatchObject({ compteId: compteA, categorieId: catX, origine: "classement" });
    const [moisSuivant] = await ajouter([{ montant: -65_000, libelle: "VIR SEPA LOYER EXEMPLE", jour: "2024-05-10" }]);
    expect(await appliquerRegles([moisSuivant!])).toBe(1);
    expect((await lire(moisSuivant!)).categorieId).toBe(catX);
  });

  test("aucune règle ne s'applique : une règle générale est créée", async () => {
    const [id] = await ajouter([{ montant: -100, libelle: "Fleuriste Exemple", etat: "sur" }]);
    await reclasserOperation(id!, cible(catX), true, uid);
    expect(await db.select().from(regleCategorisation)).toMatchObject([{ motif: "FLEURISTE EXEMPLE", compteId: null, sens: "sortie", montantMinCentimes: null, categorieId: catX }]);
  });

  test("mineur 4 : un crédit choisi sans règle au montant pose une règle AU MONTANT EXACT, pas sur la générale", async () => {
    const creditId = await creerCreditFabrique();
    await db.insert(regleCategorisation).values({ motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", categorieId: catX, origine: "classement" });
    const [op, autrePret, memeMontant] = await ajouter([
      { montant: -90_000, libelle: "ECH Prêt Exemple", etat: "sur" },
      { montant: -45_000, libelle: "ECH Prêt Exemple", jour: "2024-04-10" },
      { montant: -90_000, libelle: "ECH Prêt Exemple", jour: "2024-04-10" },
    ]);
    expect(await reclasserOperation(op!, { categorieId: catX, bienId: null, creditId }, true, uid)).toBe(2);
    const regles = await db.select().from(regleCategorisation).orderBy(regleCategorisation.creeAt);
    expect(regles.map((r) => [r.montantMinCentimes, r.creditId])).toEqual([
      [null, null],
      [90_000, creditId],
    ]);
    expect(await lire(memeMontant!)).toMatchObject({ etat: "sur", creditId });
    // L'autre prêt (autre montant) n'a pas reçu ce crédit.
    expect(await lire(autrePret!)).toMatchObject({ etat: "a_classer", creditId: null });
  });

  test("classer un groupe garde le crédit de la règle générale existante (crédit absent = garder)", async () => {
    const creditId = await creerCreditFabrique();
    await db.insert(regleCategorisation).values({ motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", categorieId: catX, creditId, origine: "classement" });
    // Une opération restée à classer (posée avant la règle) : le geste du groupe ne retire pas le crédit de la règle.
    await ajouter([{ montant: -90_000, libelle: "ECH Prêt Exemple" }]);
    expect(await classerGroupe({ libelleNormalise: "ECH PRET EXEMPLE", sens: "sortie" }, cible(catY), uid)).toBe(1);
    expect((await db.select().from(regleCategorisation))[0]).toMatchObject({ categorieId: catY, creditId });
  });
});

describe("mineur 5 : opérations sans libellé", () => {
  test("un groupe « Sans libellé » par sens, classable sans créer de règle", async () => {
    const [sortie1, sortie2, entree] = await ajouter([
      { montant: -100, libelle: "12345" },
      { montant: -200, libelle: "678 90" },
      { montant: 300, libelle: "4242" },
    ]);
    const groupes = await groupesAClasser();
    expect(groupes.map((g) => [g.libelleNormalise, g.sens, g.nombre])).toEqual(
      expect.arrayContaining([
        ["", "sortie", 2],
        ["", "entree", 1],
      ]),
    );
    expect(await classerGroupe({ libelleNormalise: "", sens: "sortie" }, cible(catX), uid)).toBe(2);
    expect(await lire(sortie1!)).toMatchObject({ etat: "sur", categorieId: catX });
    expect(await lire(sortie2!)).toMatchObject({ etat: "sur", categorieId: catX });
    expect(await lire(entree!)).toMatchObject({ etat: "a_classer" });
    expect(await db.select().from(regleCategorisation)).toHaveLength(0);
  });

  test("jamais de règle au motif vide : `poserEtAppliquerRegle` refuse, la base aussi", async () => {
    await expect(
      db.transaction((tx) => poserEtAppliquerRegle(tx, { motif: "", compteId: null, sens: "sortie", cible: cible(catX), origine: "classement" })),
    ).rejects.toThrow();
    await expect(regle("", catX)).rejects.toThrow();
    expect(await db.select().from(regleCategorisation)).toHaveLength(0);
  });

  test("reclasser une opération sans libellé « pour les semblables » ne pose aucune règle", async () => {
    const [id] = await ajouter([{ montant: -100, libelle: "2024" }]);
    expect(await reclasserOperation(id!, cible(catX), true, uid)).toBe(1);
    expect(await db.select().from(regleCategorisation)).toHaveLength(0);
  });
});

describe("mineur 14 : total d'un groupe en bigint", () => {
  test("un total au-delà de 2^31 centimes est exact", async () => {
    await ajouter([
      { montant: -2_000_000_000, libelle: "Gros Exemple" },
      { montant: -2_000_000_000, libelle: "Gros Exemple" },
    ]);
    const [g] = await groupesAClasser();
    expect(g!.totalCentimes).toBe(-4_000_000_000);
  });
});

async function creerCreditFabrique(): Promise<string> {
  const [c] = await db
    .insert(credit)
    .values({
      libelle: LIBELLE_CREDIT,
      banque: "Banque Exemple",
      capitalCentimes: 10_000_000,
      tauxPcm: 1350,
      dureeMois: 240,
      debutAt: instantDuJour("2020-01-01"),
      mensualiteCentimes: 85_000,
      etat: "valide",
    })
    .returning({ id: credit.id });
  return c!.id;
}
