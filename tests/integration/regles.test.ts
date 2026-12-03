// Tests d'intégration des règles de classement : application (précision, égalité, bornes), classement par groupe,
// reclassement manuel (Review Focus 4), regroupement des opérations à classer et volume (5 000 opérations).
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

  test("un libellé vide n'est pas classable par groupe", async () => {
    await ajouter([{ montant: -100, libelle: "12345" }]);
    expect(await classerGroupe({ libelleNormalise: "", sens: "sortie" }, cible(catX), uid)).toBe(0);
    expect(await db.select().from(regleCategorisation)).toHaveLength(0);
  });
});

describe("application des règles", () => {
  test("deux règles de même précision et de cibles différentes : l'opération reste `a_classer`", async () => {
    await regle("LOYER", catX);
    await regle("LOYER", catY);
    const [id] = await ajouter([{ montant: -50000, libelle: "Loyer Exemple" }]);
    expect(await appliquerRegles([id!])).toBe(0);
    expect(await lire(id!)).toMatchObject({ etat: "a_classer", categorieId: null });
  });

  test("une règle avec compte l'emporte sur une règle sans compte pour le même motif", async () => {
    await regle("LOYER", catX, { compteId: null });
    await regle("LOYER", catY, { compteId: compteA });
    const [surA, surB] = await ajouter([
      { montant: -100, libelle: "Loyer Exemple" },
      { compte: compteB, montant: -100, libelle: "Loyer Exemple" },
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

  test("deux règles de même précision et de même cible : classée", async () => {
    await regle("LOYER", catX);
    await regle("LOYER", catX);
    const [id] = await ajouter([{ montant: -50000, libelle: "Loyer Exemple" }]);
    expect(await appliquerRegles([id!])).toBe(1);
  });

  test("la plus précise gagne : motif plus long, puis fourchette de montant (bornes incluses, valeur absolue)", async () => {
    await regle("LOYER", catX);
    await regle("LOYER EXEMPLE", catY);
    const [long] = await ajouter([{ montant: -50000, libelle: "Loyer Exemple" }]);
    await appliquerRegles([long!]);
    expect((await lire(long!)).categorieId).toBe(catY);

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
    await regle("PHARMACIE", catY);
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
  test("triés par nombre décroissant, sens séparés, `sur` et libellés vides exclus", async () => {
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
    await regle("COMMERCE", catX);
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
