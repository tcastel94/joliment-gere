// Tests d'intégration du classement automatique par l'IA locale : choix des groupes proposés à l'IA, décisions (lot,
// repli un par un, repli « Divers »), enregistrement (règle d'origine `ia`, marque `classeeParIa`, règle existante
// jamais écrasée), relecture (validation, correction, « tous les sûrs »), reprise par une décision humaine, et tâche
// du worker (panne d'Ollama, audit sans libellé ni montant, replis comptés), essai à blanc (aucune écriture) et
// exemples du foyer donnés à l'IA (classeur, règles humaines, décisions proches).
// L'IA est un faux client piloté par le test. Données fabriquées : banque « Banque Exemple », libellés inventés.
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import {
  chargerReferentielIa,
  consigneIa,
  decisionsProches,
  deciderLot,
  enregistrerDecisions,
  essayerClassementIa,
  groupesClassesParIa,
  groupesPourIa,
  motsSignificatifs,
  nombreARelire,
  relireGroupeIa,
  typeOperation,
  validerGroupesSurs,
  type GroupePourIa,
} from "@/lib/comptes/classement-ia";
import { instantDuJour, normaliserLibelle } from "@/lib/comptes/libelle";
import { appliquerRegles, classerGroupe, reclasserOperation } from "@/lib/comptes/regles";
import { db } from "@/lib/db";
import { bien, categorie, compteBancaire, importFichier, journalAudit, operation, regleCategorisation, utilisateur } from "@/lib/db/schema";
import { ErreurIaIndisponible, ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";
import { creerTacheClassementIa, MESSAGE_CLASSEMENT_IA_INJOIGNABLE } from "@/worker/taches/classement-ia";

let uid: string;
let compteA: string;
let compteB: string;
let importId: string;
const idCategorie = async (nom: string) => (await db.select().from(categorie).where(eq(categorie.nom, nom)))[0]!.id;
const idBien = async (nom: string) => (await db.select().from(bien).where(eq(bien.nom, nom)))[0]!.id;

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(regleCategorisation);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  await db.delete(utilisateur).where(eq(utilisateur.email, "classement-ia@exemple.test"));
  const [u] = await db.insert(utilisateur).values({ email: "classement-ia@exemple.test", nomAffiche: "IA", hashMdp: "x" }).returning({ id: utilisateur.id });
  uid = u!.id;
  const comptes = await db
    .insert(compteBancaire)
    .values(["A", "B"].map((l) => ({ banque: "Banque Exemple", libelle: `Compte ${l}`, titulaire: "commun" as const, type: "courant" as const, suiviDepuis: instantDuJour("2024-01-01") })))
    .returning({ id: compteBancaire.id, libelle: compteBancaire.libelle });
  compteA = comptes.find((c) => c.libelle === "Compte A")!.id;
  compteB = comptes.find((c) => c.libelle === "Compte B")!.id;
  const [imp] = await db
    .insert(importFichier)
    .values({ sha256: randomUUID(), type: "ofx", compteId: compteA, debutAt: new Date(), finAt: new Date(), lues: 0, importees: 0, dejaConnues: 0, ecartees: 0, controle: "non_controle" })
    .returning({ id: importFichier.id });
  importId = imp!.id;
});

type Op = { compte?: string; jour?: string; montant: number; libelle: string };
async function ajouter(ops: Op[]): Promise<string[]> {
  const lignes = ops.map((o) => ({
    compteId: o.compte ?? compteA,
    dateOperation: instantDuJour(o.jour ?? "2024-03-10"),
    precisionDate: "jour" as const,
    montantCentimes: o.montant,
    libelleOrigine: o.libelle,
    libelleNormalise: normaliserLibelle(o.libelle),
    etat: "a_classer" as const,
    source: "fichier" as const,
    importId,
    empreinte: randomUUID(),
  }));
  return (await db.insert(operation).values(lignes).returning({ id: operation.id })).map((r) => r.id);
}
const lire = async (id: string) => (await db.select().from(operation).where(eq(operation.id, id)))[0]!;

type Reponse = { categorie: string; bien?: string; confiance?: "haute" | "moyenne" | "basse" };
/**
 * Faux client : pour chaque ligne « N. [sens] LIBELLÉ » du message, répond selon `regles` (premier mot-clé contenu dans
 * le libellé), sinon « Divers », certitude basse. Note les messages reçus.
 */
function fauxClient(regles: Record<string, Reponse>, recus: string[] = []): ClientIa {
  return {
    incorporer: async () => [],
    async discuterJson({ utilisateur, schema }) {
      recus.push(utilisateur);
      const classements = [...utilisateur.matchAll(/^(\d+)\. \[[^\]]+\] (.*)$/gm)].map((m) => {
        const cle = Object.keys(regles).find((k) => m[2]!.includes(k));
        const r = cle ? regles[cle]! : { categorie: "Divers" };
        return { n: Number(m[1]), categorie: r.categorie, bien: r.bien ?? "aucun", confiance: r.confiance ?? (cle ? "haute" : "basse") };
      });
      const lu = schema.safeParse({ classements });
      if (!lu.success) throw new ErreurIaReponseInvalide();
      return lu.data;
    },
  };
}
const groupe = (libelle: string, sens: "entree" | "sortie" = "sortie"): GroupePourIa => ({ libelleNormalise: normaliserLibelle(libelle), sens, exemple: libelle });

describe("groupes proposés à l'IA", () => {
  test("du plus fourni au moins fourni ; sans libellé, règle déjà posée et virement proposé exclus", async () => {
    await ajouter([
      { montant: -1000, libelle: "CARTE Supermarché Exemple" },
      { montant: -2000, libelle: "CARTE Supermarché Exemple" },
      { montant: -3000, libelle: "PRLV Énergie Exemple" },
      { montant: -4000, libelle: "12345" }, // libellé normalisé vide
      { montant: -5000, libelle: "PRLV Déjà Réglé" },
      // Virement proposé : sortie de A, entrée sur B, même montant, un jour d'écart.
      { montant: -70000, libelle: "VIR Vers Compte B", jour: "2024-03-10" },
      { montant: 70000, libelle: "VIR Depuis Compte A", compte: compteB, jour: "2024-03-11" },
    ]);
    await db.insert(regleCategorisation).values({ motif: "PRLV DEJA REGLE", compteId: null, sens: "sortie", categorieId: await idCategorie("Divers"), origine: "classement" });
    // Une règle propre à un compte ne retire pas le groupe : seule la règle générale de même identité le fait.
    await db.insert(regleCategorisation).values({ motif: "PRLV ENERGIE EXEMPLE", compteId: compteB, sens: "sortie", categorieId: await idCategorie("Divers"), origine: "classement" });

    const groupes = await groupesPourIa(10);
    expect(groupes.map((g) => `${g.sens}|${g.libelleNormalise}`)).toEqual(["sortie|CARTE SUPERMARCHE EXEMPLE", "sortie|PRLV ENERGIE EXEMPLE"]);
    expect(await groupesPourIa(1)).toHaveLength(1);
  });
});

describe("décisions de l'IA", () => {
  test("la consigne liste les catégories et les biens, jamais « Transfert interne » ; aucun montant n'est envoyé", async () => {
    const ref = await chargerReferentielIa();
    const consigne = consigneIa(ref);
    expect(consigne).toContain("- Courses (vie courante du foyer)");
    expect(consigne).toContain("- BCR (résidence principale du foyer)");
    expect(consigne).not.toContain("Transfert interne");

    const recus: string[] = [];
    await deciderLot(fauxClient({}, recus), [groupe("CARTE Supermarché Exemple")], ref);
    expect(recus).toEqual(["Opérations à classer :\n1. [sortie] CARTE Supermarché Exemple"]);
  });

  test("le foyer sert d'exemple : classeur et règles humaines cités, jamais les règles de l'IA ni les transferts", async () => {
    await db.insert(categorie).values({ nom: "LCD", nature: "revenu" }).onConflictDoNothing({ target: categorie.nom });
    const lcd = await idCategorie("LCD");
    const chessy = await idBien("Chessy");
    const [transfert] = await db.select().from(categorie).where(eq(categorie.nature, "transfert_interne")).limit(1);
    // Classeur : la sous-catégorie est le libellé.
    const classeur = (libelle: string, categorieId: string, bienId: string | null = null) => ({
      compteId: compteA,
      dateOperation: instantDuJour("2022-05-01"),
      precisionDate: "mois" as const,
      montantCentimes: -1000,
      libelleOrigine: libelle,
      libelleNormalise: normaliserLibelle(libelle),
      categorieId,
      bienId,
      etat: "sur" as const,
      source: "classeur" as const,
      importId,
      empreinte: randomUUID(),
    });
    await db.insert(operation).values([classeur("Booking", lcd, chessy), classeur("Booking", lcd, chessy), ...(transfert ? [classeur("Epargne Livret", transfert.id)] : [])]);
    await db.insert(regleCategorisation).values([
      { motif: "PRLV SEPA FOURNISSEUR ENERGIE", compteId: null, sens: "sortie", categorieId: await idCategorie("Énergie et eau"), origine: "classement" },
      { motif: "CARTE DEVINETTE", compteId: null, sens: "sortie", categorieId: await idCategorie("Loisirs et vacances"), origine: "ia", confiance: "basse" },
    ]);

    const ref = await chargerReferentielIa();
    const consigne = consigneIa(ref, { exemplesFoyer: true });
    expect(consigne).toContain("- LCD (revenu) ; ce foyer y range par exemple : Booking");
    expect(consigne).toContain("- Énergie et eau (vie courante du foyer) ; ce foyer y range par exemple : PRLV SEPA FOURNISSEUR ENERGIE");
    expect(consigne).not.toContain("DEVINETTE");
    expect(consigne).not.toContain("Epargne Livret");
    // Sans demande explicite (consigne commune, celle que Claude reçoit) : aucun exemple du foyer n'est cité.
    const commune = consigneIa(ref);
    expect(commune).toContain("- LCD (revenu)\n");
    expect(commune).not.toContain("Booking");
    expect(commune).not.toContain("FOURNISSEUR ENERGIE");
    expect(commune).not.toContain("foyer lui-même");

    // Sous chaque ligne : les décisions du foyer qui partagent un mot significatif (« BOOKING »), avec leur bien.
    const recus: string[] = [];
    await deciderLot(fauxClient({}, recus), [groupe("PRLV SEPA Booking.com B.V."), groupe("CARTE Boulangerie Exemple"), groupe("PRLV SEPA Autre")], ref);
    expect(recus).toEqual([
      [
        "Opérations à classer :",
        "1. [sortie] PRLV SEPA Booking.com B.V.",
        "   décisions du foyer pour des libellés proches : « Booking » → LCD, bien Chessy",
        // « CARTE », « PRLV » et « SEPA » ne rapprochent jamais deux libellés.
        "2. [sortie] CARTE Boulangerie Exemple",
        "3. [sortie] PRLV SEPA Autre",
      ].join("\n"),
    ]);
  });

  test("type d'opération d'après le premier mot du libellé", () => {
    expect(["CARTE 12/03 Boulangerie", "PRLV SEPA Exemple", "VIR INST Exemple", "CHQ 123", "RETRAIT DAB", "Exemple"].map(typeOperation)).toEqual([
      "carte",
      "prélèvement",
      "virement",
      "chèque",
      "retrait",
      "autre",
    ]);
  });

  test("décisions proches : mots vides ignorés, mot trop courant ignoré, une décision par catégorie et bien", () => {
    expect(motsSignificatifs("PRLV SEPA Booking.com B.V. 12/03")).toEqual(["BOOKING"]);
    const e = (libelle: string, categorie: string, poids = 1) => ({ libelle, categorie, bien: null, poids });
    const exemples = [e("Booking", "LCD", 5), e("Booking frais", "LCD", 1), e("Hotel Booking", "Loisirs", 2), ...Array.from({ length: 30 }, (_, i) => e(`Courant ${i}`, "Divers"))];
    expect(decisionsProches("PRLV Booking", exemples).map((x) => [x.libelle, x.categorie])).toEqual([
      ["Booking", "LCD"],
      ["Hotel Booking", "Loisirs"],
    ]);
    // « COURANT » est dans 30 exemples : trop courant pour rapprocher quoi que ce soit.
    expect(decisionsProches("VIR Courant", exemples)).toEqual([]);
  });

  test("un lot : catégorie, bien et certitude traduits en identifiants", async () => {
    const ref = await chargerReferentielIa();
    const ia = fauxClient({ Supermarché: { categorie: "Courses" }, Syndic: { categorie: "Copropriété et syndic", bien: "Chessy", confiance: "moyenne" } });
    const decisions = await deciderLot(ia, [groupe("CARTE Supermarché Exemple"), groupe("PRLV Syndic Chessy"), groupe("VIR Inconnu")], ref);
    expect(decisions).toMatchObject([
      { libelleNormalise: "CARTE SUPERMARCHE EXEMPLE", categorieId: await idCategorie("Courses"), bienId: null, confiance: "haute" },
      { libelleNormalise: "PRLV SYNDIC CHESSY", categorieId: await idCategorie("Copropriété et syndic"), bienId: await idBien("Chessy"), confiance: "moyenne" },
      // « Divers » choisi par l'IA elle-même : ce n'est pas un repli.
      { libelleNormalise: "VIR INCONNU", categorieId: ref.diversId, bienId: null, confiance: "basse", repli: false },
    ]);
  });

  test("réponse illisible pour le lot : chaque groupe est redemandé seul ; encore illisible : « Divers », certitude basse", async () => {
    const ref = await chargerReferentielIa();
    let appels = 0;
    const base = fauxClient({ Supermarché: { categorie: "Courses" } });
    const ia: ClientIa = {
      incorporer: base.incorporer,
      async discuterJson(p) {
        appels += 1;
        // Le lot entier échoue ; seul, le groupe « Obscur » échoue encore.
        if (p.utilisateur.includes("\n2. ") || p.utilisateur.includes("Obscur")) throw new ErreurIaReponseInvalide();
        return base.discuterJson(p);
      },
    };
    const decisions = await deciderLot(ia, [groupe("CARTE Supermarché Exemple"), groupe("PRLV Obscur")], ref);
    expect(appels).toBe(3);
    expect(decisions).toMatchObject([
      { categorieId: await idCategorie("Courses"), confiance: "haute", repli: false },
      { categorieId: ref.diversId, bienId: null, confiance: "basse", repli: true },
    ]);
  });

  test("une catégorie hors liste est refusée par le schéma (repli), jamais créée", async () => {
    const ref = await chargerReferentielIa();
    const avant = (await db.select().from(categorie)).length;
    const decisions = await deciderLot(fauxClient({ Supermarché: { categorie: "Catégorie Inventée" } }), [groupe("CARTE Supermarché Exemple")], ref);
    expect(decisions).toMatchObject([{ categorieId: ref.diversId, confiance: "basse" }]);
    expect((await db.select().from(categorie)).length).toBe(avant);
  });

  test("Ollama indisponible : l'erreur remonte", async () => {
    const ref = await chargerReferentielIa();
    const ia: ClientIa = { incorporer: async () => [], discuterJson: async () => Promise.reject(new ErreurIaIndisponible()) };
    await expect(deciderLot(ia, [groupe("CARTE Supermarché Exemple")], ref)).rejects.toBeInstanceOf(ErreurIaIndisponible);
  });
});

describe("enregistrement", () => {
  test("règle d'origine `ia`, opérations `sur` et marquées ; le relevé suivant réutilise la règle sans IA", async () => {
    const ids = await ajouter([
      { montant: -1000, libelle: "CARTE Supermarché Exemple" },
      { montant: -2000, libelle: "CARTE Supermarché Exemple", compte: compteB },
      { montant: 500, libelle: "CARTE Supermarché Exemple" }, // même libellé, autre sens : autre groupe
    ]);
    const courses = await idCategorie("Courses");
    const r = await enregistrerDecisions([{ ...groupe("CARTE Supermarché Exemple"), categorieId: courses, bienId: null, confiance: "moyenne", repli: false }]);
    expect(r).toEqual({ groupes: 1, operations: 2, replis: 0, parClaude: 0 });
    expect(await db.select().from(regleCategorisation)).toMatchObject([{ motif: "CARTE SUPERMARCHE EXEMPLE", compteId: null, sens: "sortie", origine: "ia", confiance: "moyenne", categorieId: courses }]);
    expect(await lire(ids[0]!)).toMatchObject({ etat: "sur", categorieId: courses, classeeParIa: true, classeeManuellement: false });
    expect(await lire(ids[1]!)).toMatchObject({ etat: "sur", classeeParIa: true });
    expect(await lire(ids[2]!)).toMatchObject({ etat: "a_classer", classeeParIa: false });

    const [suivante] = await ajouter([{ montant: -3300, libelle: "CARTE Supermarché Exemple", jour: "2024-04-02" }]);
    expect(await appliquerRegles([suivante!])).toBe(1);
    expect(await lire(suivante!)).toMatchObject({ etat: "sur", categorieId: courses, classeeParIa: true });
    expect(await nombreARelire()).toBe(3);
  });

  test("une règle existante n'est jamais écrasée", async () => {
    const [id] = await ajouter([{ montant: -1000, libelle: "CARTE Supermarché Exemple" }]);
    const sante = await idCategorie("Santé");
    await classerGroupe({ libelleNormalise: "CARTE SUPERMARCHE EXEMPLE", sens: "sortie" }, { categorieId: sante, bienId: null }, uid);
    const r = await enregistrerDecisions([{ ...groupe("CARTE Supermarché Exemple"), categorieId: await idCategorie("Courses"), bienId: null, confiance: "haute", repli: false }]);
    expect(r).toEqual({ groupes: 0, operations: 0, replis: 0, parClaude: 0 });
    expect(await db.select().from(regleCategorisation)).toMatchObject([{ origine: "classement", confiance: null, categorieId: sante }]);
    expect(await lire(id!)).toMatchObject({ categorieId: sante, classeeParIa: false });
  });
});

describe("relecture", () => {
  async function classerParIa(libelle: string, categorieNom: string, confiance: "haute" | "moyenne" | "basse", montants: number[]) {
    const ids = await ajouter(montants.map((montant) => ({ montant, libelle })));
    await enregistrerDecisions([{ ...groupe(libelle, montants[0]! > 0 ? "entree" : "sortie"), categorieId: await idCategorie(categorieNom), bienId: null, confiance, repli: false }]);
    const [regle] = await db.select().from(regleCategorisation).where(eq(regleCategorisation.motif, normaliserLibelle(libelle)));
    return { ids, regleId: regle!.id };
  }

  test("liste : les moins sûrs d'abord, puis les plus fournis", async () => {
    await classerParIa("CARTE Supermarché Exemple", "Courses", "haute", [-1000, -2000, -3000]);
    await classerParIa("VIR Inconnu", "Divers", "basse", [-500]);
    await classerParIa("PRLV Énergie Exemple", "Énergie et eau", "moyenne", [-4000, -4100]);
    const groupes = await groupesClassesParIa();
    expect(groupes.map((g) => [g.exemple, g.confiance, g.nombre, g.totalCentimes])).toEqual([
      ["VIR Inconnu", "basse", 1, -500],
      ["PRLV Énergie Exemple", "moyenne", 2, -8100],
      ["CARTE Supermarché Exemple", "haute", 3, -6000],
    ]);
    // Tri par volume : les plus fournis d'abord, toutes certitudes confondues ; à nombre égal, les moins sûrs d'abord.
    await classerParIa("VIR Autre Inconnu", "Divers", "basse", [-600, -700]);
    expect((await groupesClassesParIa("volume")).map((g) => [g.exemple, g.confiance, g.nombre])).toEqual([
      ["CARTE Supermarché Exemple", "haute", 3],
      ["VIR Autre Inconnu", "basse", 2],
      ["PRLV Énergie Exemple", "moyenne", 2],
      ["VIR Inconnu", "basse", 1],
    ]);
  });

  test("valider : la règle devient celle de l'utilisateur, les opérations ne sont plus à relire", async () => {
    const { ids, regleId } = await classerParIa("CARTE Supermarché Exemple", "Courses", "moyenne", [-1000, -2000]);
    expect(await relireGroupeIa(regleId, null, uid)).toBe(2);
    expect(await db.select().from(regleCategorisation)).toMatchObject([{ origine: "classement", confiance: null, categorieId: await idCategorie("Courses") }]);
    expect(await lire(ids[0]!)).toMatchObject({ etat: "sur", categorieId: await idCategorie("Courses"), classeeParIa: false });
    expect(await groupesClassesParIa()).toEqual([]);
    // Déjà relue : rien à refaire.
    expect(await relireGroupeIa(regleId, null, uid)).toBeNull();
    const [a] = await db.select().from(journalAudit).where(and(eq(journalAudit.action, "comptes.classement"), eq(journalAudit.utilisateurId, uid)));
    expect(a!.details).toEqual({ operations: 2, reglesCreees: 0, reglesMisesAJour: 1, relectureIa: true });
  });

  test("corriger : la règle et ses opérations prennent la catégorie et le bien choisis", async () => {
    const { ids, regleId } = await classerParIa("PRLV Syndic Exemple", "Divers", "basse", [-9000, -9100]);
    const cible = { categorieId: await idCategorie("Copropriété et syndic"), bienId: await idBien("Chessy") };
    expect(await relireGroupeIa(regleId, cible, uid)).toBe(2);
    expect(await db.select().from(regleCategorisation)).toMatchObject([{ origine: "correction", confiance: null, ...cible }]);
    for (const id of ids) expect(await lire(id)).toMatchObject({ etat: "sur", ...cible, classeeParIa: false });
    // La règle corrigée vaut pour le relevé suivant, sans marque.
    const [suivante] = await ajouter([{ montant: -9200, libelle: "PRLV Syndic Exemple" }]);
    await appliquerRegles([suivante!]);
    expect(await lire(suivante!)).toMatchObject({ etat: "sur", ...cible, classeeParIa: false });
  });

  test("« valider tous les sûrs » ne touche que la certitude haute", async () => {
    const sur = await classerParIa("CARTE Supermarché Exemple", "Courses", "haute", [-1000, -2000]);
    const doute = await classerParIa("VIR Inconnu", "Divers", "basse", [-500]);
    expect(await validerGroupesSurs(uid)).toEqual({ groupes: 1, operations: 2 });
    expect(await lire(sur.ids[0]!)).toMatchObject({ classeeParIa: false });
    expect(await lire(doute.ids[0]!)).toMatchObject({ classeeParIa: true });
    expect(await validerGroupesSurs(uid)).toEqual({ groupes: 0, operations: 0 });
  });

  test("reclasser une opération « pour les semblables » reprend la règle de l'IA et ses autres opérations", async () => {
    const { ids } = await classerParIa("PRLV Mutuelle Exemple", "Divers", "basse", [-3000, -3100, -3200]);
    const sante = await idCategorie("Santé");
    await reclasserOperation(ids[0]!, { categorieId: sante, bienId: null }, true, uid);
    expect(await db.select().from(regleCategorisation)).toMatchObject([{ origine: "correction", confiance: null, categorieId: sante }]);
    for (const id of ids) expect(await lire(id)).toMatchObject({ categorieId: sante, classeeParIa: false });
    expect(await lire(ids[0]!)).toMatchObject({ classeeManuellement: true });
    expect(await lire(ids[1]!)).toMatchObject({ classeeManuellement: false });
  });

  test("reclasser une seule opération classée par l'IA ne touche ni la règle ni les autres", async () => {
    const { ids } = await classerParIa("PRLV Mutuelle Exemple", "Divers", "basse", [-3000, -3100]);
    const sante = await idCategorie("Santé");
    await reclasserOperation(ids[0]!, { categorieId: sante, bienId: null }, false, uid);
    expect(await lire(ids[0]!)).toMatchObject({ categorieId: sante, classeeParIa: false, classeeManuellement: true });
    expect(await lire(ids[1]!)).toMatchObject({ categorieId: await idCategorie("Divers"), classeeParIa: true });
    expect(await db.select().from(regleCategorisation)).toMatchObject([{ origine: "ia", confiance: "basse" }]);
  });
});

describe("tâche du worker", () => {
  const lancer = (ia: ClientIa) => creerTacheClassementIa({ ia: () => ia }).executer({ signal: new AbortController().signal });

  test("classe tout ce qui reste à classer, par lots, et journalise des compteurs seulement", async () => {
    // 20 groupes : deux lots (15 + 5).
    const ops = Array.from({ length: 20 }, (_, i) => ({ montant: -1000 - i, libelle: `CARTE Commerce ${String.fromCharCode(65 + i)}XY Exemple` }));
    await ajouter([...ops, { montant: -777, libelle: "CARTE Commerce AXY Exemple" }]);
    const recus: string[] = [];
    await lancer(fauxClient({ Commerce: { categorie: "Achats divers", confiance: "moyenne" } }, recus));
    expect(recus).toHaveLength(2);
    const restantes = await db.select().from(operation).where(eq(operation.etat, "a_classer"));
    expect(restantes).toEqual([]);
    expect(await nombreARelire()).toBe(21);
    const [a] = await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.classement_ia")).orderBy(journalAudit.creeAt);
    expect(a).toMatchObject({ utilisateurId: null, details: { groupes: 20, operations: 21, replis: 0 } });
    // Second passage : plus rien à faire, l'IA n'est pas appelée.
    await lancer(fauxClient({}, recus));
    expect(recus).toHaveLength(2);
  });

  test("un groupe sans réponse lisible est compté à part dans le journal d'audit", async () => {
    await ajouter([{ montant: -1000, libelle: "CARTE Supermarché Exemple" }, { montant: -2000, libelle: "PRLV Obscur" }]);
    const base = fauxClient({ Supermarché: { categorie: "Courses" } });
    const ia: ClientIa = {
      incorporer: base.incorporer,
      discuterJson: (p) => (p.utilisateur.includes("Obscur") ? Promise.reject(new ErreurIaReponseInvalide()) : base.discuterJson(p)),
    };
    await lancer(ia);
    const [a] = await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.classement_ia")).orderBy(desc(journalAudit.creeAt)).limit(1);
    expect(a).toMatchObject({ details: { groupes: 2, operations: 2, replis: 1 } });
  });

  test("Ollama injoignable : échec au message fixe, rien n'est classé", async () => {
    const [id] = await ajouter([{ montant: -1000, libelle: "CARTE Supermarché Exemple" }]);
    const ia: ClientIa = { incorporer: async () => [], discuterJson: async () => Promise.reject(new ErreurIaIndisponible()) };
    await expect(lancer(ia)).rejects.toThrow(MESSAGE_CLASSEMENT_IA_INJOIGNABLE);
    expect(await lire(id!)).toMatchObject({ etat: "a_classer", classeeParIa: false });
    expect(await db.select().from(regleCategorisation)).toEqual([]);
  });
});

describe("essai à blanc", () => {
  test("rejoue les groupes classés par l'IA, compare avec la base et n'écrit rien", async () => {
    await ajouter([
      { montant: -1000, libelle: "CARTE Supermarché Exemple" },
      { montant: -1100, libelle: "CARTE Supermarché Exemple" },
      { montant: -2000, libelle: "CARTE Bricolage Exemple" },
      { montant: -3000, libelle: "PRLV Obscur" },
      { montant: -4000, libelle: "CARTE Déjà Relu" },
    ]);
    // Premier passage : tout en « Divers ». Un groupe est ensuite validé : il ne doit plus être rejoué.
    await creerTacheClassementIa({ ia: () => fauxClient({}) }).executer({ signal: new AbortController().signal });
    const relu = (await groupesClassesParIa()).find((g) => g.exemple === "CARTE Déjà Relu")!;
    await relireGroupeIa(relu.regleId, null, uid);
    const reglesAvant = await db.select().from(regleCategorisation).orderBy(regleCategorisation.motif);
    const opsAvant = await db.select().from(operation).orderBy(operation.id);
    const auditsAvant = (await db.select().from(journalAudit)).length;

    // Nouvelle « consigne » : le supermarché et le bricolage sont reconnus, « Obscur » reste illisible.
    const base = fauxClient({ Supermarché: { categorie: "Courses" }, Bricolage: { categorie: "Maison et équipement", confiance: "moyenne" } });
    let attentes = 0;
    const ia: ClientIa = {
      incorporer: base.incorporer,
      discuterJson: (p) => (p.utilisateur.includes("Obscur") ? Promise.reject(new ErreurIaReponseInvalide()) : base.discuterJson(p)),
    };
    const bilan = await essayerClassementIa(ia, { avantAppel: async () => void (attentes += 1) });
    expect(attentes).toBe(1);
    expect(bilan).toEqual({
      groupes: 3,
      inchanges: 1, // « Obscur » : « Divers » en base, « Divers » par repli à l'essai
      replis: 1,
      parCategorie: [
        { categorie: "Courses", haute: 1, moyenne: 0, basse: 0 },
        { categorie: "Divers", haute: 0, moyenne: 0, basse: 1 },
        { categorie: "Maison et équipement", haute: 0, moyenne: 1, basse: 0 },
      ],
      deplacements: [
        { de: "Divers", vers: "Courses", groupes: 1 },
        { de: "Divers", vers: "Maison et équipement", groupes: 1 },
      ],
      // Aucun exemple du foyer en base : aucune décision proche ; « PRLV Obscur » reste en « Divers ».
      avecProches: 0,
      diversParType: [{ type: "prélèvement", avecProches: 0, sansProches: 1 }],
    });
    // Rien n'a bougé en base.
    expect(await db.select().from(regleCategorisation).orderBy(regleCategorisation.motif)).toEqual(reglesAvant);
    expect(await db.select().from(operation).orderBy(operation.id)).toEqual(opsAvant);
    expect((await db.select().from(journalAudit)).length).toBe(auditsAvant);
    // Réglages d'essai : un groupe par appel, réflexion demandée à chaque appel.
    const reflexions: (boolean | undefined)[] = [];
    const espion: ClientIa = { incorporer: base.incorporer, discuterJson: (p) => (reflexions.push(p.reflexion), base.discuterJson(p)) };
    await essayerClassementIa(espion, { tailleLot: 1, reflexion: true });
    expect(reflexions).toEqual([true, true, true]);
    // Par défaut (tâche du worker) : pas de réflexion.
    reflexions.length = 0;
    await deciderLot(espion, [groupe("CARTE Supermarché Exemple")], await chargerReferentielIa());
    expect(reflexions).toEqual([false]);
    // `limite` : les groupes les plus fournis d'abord.
    const court = await essayerClassementIa(base, { limite: 1 });
    expect(court).toMatchObject({ groupes: 1, parCategorie: [{ categorie: "Courses", haute: 1 }] });
  });
});
