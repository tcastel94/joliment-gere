// Tests d'intégration des transferts internes proposés (spec §9.2) : paires à 3 jours au plus entre deux comptes,
// appariement déterministe (la paire la plus proche, chaque opération une seule fois), confirmation explicite.
// Données fabriquées : banque « Banque Exemple », libellés inventés.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { instantDuJour, normaliserLibelle } from "@/lib/comptes/libelle";
import { appliquerRegles, classerGroupe } from "@/lib/comptes/regles";
import { chiffresDuMois } from "@/lib/comptes/totaux";
import { confirmerVirement, propositionsVirements } from "@/lib/comptes/virements";
import { db } from "@/lib/db";
import { categorie, compteBancaire, importFichier, journalAudit, operation, regleCategorisation, utilisateur } from "@/lib/db/schema";

let uid: string;
let compteA: string;
let compteB: string;
let importId: string;

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(regleCategorisation);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  await db.delete(utilisateur).where(eq(utilisateur.email, "virements@exemple.test"));
  const [u] = await db.insert(utilisateur).values({ email: "virements@exemple.test", nomAffiche: "Virements", hashMdp: "x" }).returning({ id: utilisateur.id });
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
});

type Op = { compte: string; jour: string; montant: number; libelle?: string; etat?: "sur" | "a_classer"; precision?: "jour" | "mois" };
async function ajouter(o: Op): Promise<string> {
  const libelle = o.libelle ?? "Virement Exemple";
  const [r] = await db
    .insert(operation)
    .values({
      compteId: o.compte,
      dateOperation: instantDuJour(o.jour),
      precisionDate: o.precision ?? "jour",
      montantCentimes: o.montant,
      libelleOrigine: libelle,
      libelleNormalise: normaliserLibelle(libelle),
      etat: o.etat ?? "a_classer",
      source: "fichier",
      importId,
      empreinte: randomUUID(),
    })
    .returning({ id: operation.id });
  return r!.id;
}
const lire = async (id: string) => (await db.select().from(operation).where(eq(operation.id, id)))[0]!;

describe("propositions", () => {
  test("paire à 2 jours proposée, avec les jours et les comptes", async () => {
    const s = await ajouter({ compte: compteA, jour: "2024-03-10", montant: -20000, libelle: "Vir vers épargne" });
    const e = await ajouter({ compte: compteB, jour: "2024-03-12", montant: 20000, libelle: "Vir de compte joint" });
    expect(await propositionsVirements()).toEqual([
      { sortieId: s, entreeId: e, montantCentimes: 20000, jourSortie: "2024-03-10", jourEntree: "2024-03-12", compteSortie: "Compte A", compteEntree: "Compte B" },
    ]);
  });

  test("3 jours : proposée (borne incluse) ; 4 jours : non", async () => {
    await ajouter({ compte: compteA, jour: "2024-03-10", montant: -100 });
    await ajouter({ compte: compteB, jour: "2024-03-07", montant: 100 });
    await ajouter({ compte: compteA, jour: "2024-05-10", montant: -300 });
    await ajouter({ compte: compteB, jour: "2024-05-14", montant: 300 });
    const p = await propositionsVirements();
    expect(p.map((x) => x.montantCentimes)).toEqual([100]);
  });

  test("même compte, montants non opposés, opération `sur` ou date au mois : jamais proposées", async () => {
    await ajouter({ compte: compteA, jour: "2024-03-10", montant: -100 });
    await ajouter({ compte: compteA, jour: "2024-03-10", montant: 100 });
    await ajouter({ compte: compteA, jour: "2024-03-10", montant: -200 });
    await ajouter({ compte: compteB, jour: "2024-03-10", montant: 201 });
    await ajouter({ compte: compteA, jour: "2024-03-10", montant: -300 });
    await ajouter({ compte: compteB, jour: "2024-03-10", montant: 300, etat: "sur" });
    await ajouter({ compte: compteA, jour: "2024-03-10", montant: -400 });
    await ajouter({ compte: compteB, jour: "2024-03-10", montant: 400, precision: "mois" });
    expect(await propositionsVirements()).toEqual([]);
  });

  test("une sortie et deux entrées candidates : une seule proposition, la plus proche ; l'autre entrée reste libre", async () => {
    const s = await ajouter({ compte: compteA, jour: "2024-03-10", montant: -5000 });
    await ajouter({ compte: compteB, jour: "2024-03-13", montant: 5000 });
    const proche = await ajouter({ compte: compteB, jour: "2024-03-11", montant: 5000 });
    const p = await propositionsVirements();
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ sortieId: s, entreeId: proche });
  });

  test("appariement glouton : chaque opération n'est utilisée qu'une fois, résultat stable", async () => {
    // s1 (jour 10) est à 1 jour de e1 (11) ; s2 (jour 12) est à 1 jour de e1 et à 2 de e2 (14) : e1 va à la paire la plus proche.
    const s1 = await ajouter({ compte: compteA, jour: "2024-03-10", montant: -700 });
    const s2 = await ajouter({ compte: compteA, jour: "2024-03-12", montant: -700 });
    const e1 = await ajouter({ compte: compteB, jour: "2024-03-11", montant: 700 });
    const e2 = await ajouter({ compte: compteB, jour: "2024-03-14", montant: 700 });
    const p1 = await propositionsVirements();
    const p2 = await propositionsVirements();
    expect(p1).toEqual(p2);
    const paires = p1.map((x) => [x.sortieId, x.entreeId]);
    expect(paires).toHaveLength(2);
    expect(new Set(p1.map((x) => x.sortieId)).size).toBe(2);
    expect(new Set(p1.map((x) => x.entreeId)).size).toBe(2);
    // égalité de distance (s1-e1 = 1 jour, s2-e1 = 1 jour) : la date de sortie la plus ancienne l'emporte.
    expect(paires).toContainEqual([s1, e1]);
    expect(paires).toContainEqual([s2, e2]);
  });
});

describe("confirmation", () => {
  test("rien n'est classé sans confirmation ; après confirmation, les deux sont `sur` et ne sont plus proposées", async () => {
    const s = await ajouter({ compte: compteA, jour: "2024-03-10", montant: -20000 });
    const e = await ajouter({ compte: compteB, jour: "2024-03-11", montant: 20000 });
    expect(await propositionsVirements()).toHaveLength(1);
    expect(await lire(s)).toMatchObject({ etat: "a_classer", categorieId: null });
    expect(await lire(e)).toMatchObject({ etat: "a_classer", categorieId: null });

    await confirmerVirement(s, e, false, uid);
    const [transfert] = await db.select().from(categorie).where(and(eq(categorie.nom, "Transfert interne"), eq(categorie.nature, "transfert_interne")));
    for (const id of [s, e]) expect(await lire(id)).toMatchObject({ etat: "sur", categorieId: transfert!.id, classeeManuellement: true });
    expect(await propositionsVirements()).toEqual([]);
    expect(await db.select().from(regleCategorisation)).toHaveLength(0);
    const audit = await db.select().from(journalAudit).where(and(eq(journalAudit.action, "comptes.virement"), eq(journalAudit.utilisateurId, uid)));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.details).toEqual({ operations: 2, reglesCreees: 0 });
  });

  test("avec règles : une par côté (libellé, sens, compte) ; elles classent les semblables `a_classer`", async () => {
    const s = await ajouter({ compte: compteA, jour: "2024-03-10", montant: -20000, libelle: "Vir vers épargne 1" });
    const e = await ajouter({ compte: compteB, jour: "2024-03-10", montant: 20000, libelle: "Vir de compte joint 1" });
    const suivante = await ajouter({ compte: compteA, jour: "2024-04-10", montant: -3000, libelle: "Vir vers épargne 2" });
    await confirmerVirement(s, e, true, uid);
    const regles = await db.select().from(regleCategorisation);
    expect(regles.map((r) => [r.motif, r.sens, r.compteId, r.origine]).sort()).toEqual(
      [
        ["VIR DE COMPTE JOINT", "entree", compteB, "classement"],
        ["VIR VERS EPARGNE", "sortie", compteA, "classement"],
      ].sort(),
    );
    expect((await lire(suivante)).etat).toBe("sur");
    const audit = await db.select().from(journalAudit).where(and(eq(journalAudit.action, "comptes.virement"), eq(journalAudit.utilisateurId, uid)));
    expect(audit[0]!.details).toEqual({ operations: 3, reglesCreees: 2 });
  });

  test("C-1 : la règle d'un virement « VIR SEPA » ne prend pas le loyer « VIR SEPA LOYER », qui se classe et reste compté", async () => {
    const loyer = await ajouter({ compte: compteA, jour: "2024-03-05", montant: -65_000, libelle: "VIR SEPA LOYER EXEMPLE" });
    const s = await ajouter({ compte: compteA, jour: "2024-03-10", montant: -20_000, libelle: "VIR SEPA" });
    const e = await ajouter({ compte: compteB, jour: "2024-03-11", montant: 20_000, libelle: "VIR SEPA RECU" });
    await confirmerVirement(s, e, true, uid);
    // Le loyer déjà en base reste à classer : il n'est pas passé en « Transfert interne ».
    expect(await lire(loyer)).toMatchObject({ etat: "a_classer", categorieId: null });

    const [cat] = await db.insert(categorie).values({ nom: "Loyer virements test", nature: "vie_courante" }).returning({ id: categorie.id });
    expect(await classerGroupe({ libelleNormalise: "VIR SEPA LOYER EXEMPLE", sens: "sortie" }, { categorieId: cat!.id, bienId: null }, uid)).toBe(1);
    expect(await lire(loyer)).toMatchObject({ etat: "sur", categorieId: cat!.id });

    // Le loyer du mois suivant arrive classé « Loyer », et il compte dans les sorties du mois.
    const suivant = await ajouter({ compte: compteA, jour: "2024-04-05", montant: -65_000, libelle: "VIR SEPA LOYER EXEMPLE" });
    expect(await appliquerRegles([suivant])).toBe(1);
    expect(await lire(suivant)).toMatchObject({ etat: "sur", categorieId: cat!.id });
    expect((await chiffresDuMois({ type: "foyer" }, 2024, 4)).sortiesCentimes).toBe(65_000);
    await db.delete(operation);
    await db.delete(regleCategorisation);
    await db.delete(categorie).where(eq(categorie.id, cat!.id));
  });

  test("refus (rien de modifié) : paire invalide, opération déjà classée ou inconnue", async () => {
    const s = await ajouter({ compte: compteA, jour: "2024-03-10", montant: -100 });
    const memeCompte = await ajouter({ compte: compteA, jour: "2024-03-10", montant: 100 });
    const loin = await ajouter({ compte: compteB, jour: "2024-03-20", montant: 100 });
    const autre = await ajouter({ compte: compteB, jour: "2024-03-10", montant: 101 });
    const dejaSur = await ajouter({ compte: compteB, jour: "2024-03-10", montant: 100, etat: "sur" });
    for (const e of [memeCompte, loin, autre, dejaSur, randomUUID()]) {
      await expect(confirmerVirement(s, e, true, uid)).rejects.toThrow();
    }
    expect(await lire(s)).toMatchObject({ etat: "a_classer", categorieId: null });
    expect(await db.select().from(regleCategorisation)).toHaveLength(0);
  });
});
