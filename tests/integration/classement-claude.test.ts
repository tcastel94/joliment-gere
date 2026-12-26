// Tests d'intégration du classement des paiements par carte et des prélèvements par Claude (conception du 13/12/2026) :
// ce qui sort (libellés normalisés des deux familles permises, rien d'autre), plafond mensuel et consommation, replis
// sur l'IA locale (panne, refus, réponse incomplète, plafond), aiguillage dans la tâche du worker, audit en compteurs,
// et essai à blanc (aucune règle ni opération écrite).
// Claude et Ollama sont de faux clients pilotés par le test. Données fabriquées : libellés et noms inventés.
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { ajouterConsommation, consommationDuMois, plafondMensuel } from "@/lib/assistant/consommation";
import { deciderLotClaude, essayerClassementClaude, TAILLE_LOT_CLAUDE, type ClientClaudeClassement } from "@/lib/comptes/classement-claude";
import { chargerReferentielIa, type GroupePourIa } from "@/lib/comptes/classement-ia";
import { instantDuJour, normaliserLibelle } from "@/lib/comptes/libelle";
import { db } from "@/lib/db";
import { categorie, compteBancaire, consommationClaude, importFichier, journalAudit, operation, regleCategorisation } from "@/lib/db/schema";
import { ErreurClaudeIndisponible, ErreurClaudeRefus } from "@/lib/ia/claude";
import { ErreurIaIndisponible, ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";
import { creerTacheClassementIa, MESSAGE_CLASSEMENT_IA_INJOIGNABLE } from "@/worker/taches/classement-ia";

let compteA: string;
let importId: string;
const idCategorie = async (nom: string) => (await db.select().from(categorie).where(eq(categorie.nom, nom)))[0]!.id;

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(regleCategorisation);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  await db.delete(consommationClaude);
  const [c] = await db
    .insert(compteBancaire)
    .values({ banque: "Banque Exemple", libelle: "Compte A", titulaire: "commun", type: "courant", suiviDepuis: instantDuJour("2024-01-01") })
    .returning({ id: compteBancaire.id });
  compteA = c!.id;
  const [imp] = await db
    .insert(importFichier)
    .values({ sha256: randomUUID(), type: "ofx", compteId: compteA, debutAt: new Date(), finAt: new Date(), lues: 0, importees: 0, dejaConnues: 0, ecartees: 0, controle: "non_controle" })
    .returning({ id: importFichier.id });
  importId = imp!.id;
});

async function ajouter(ops: { montant: number; libelle: string; source?: "fichier" | "classeur" }[]): Promise<void> {
  await db.insert(operation).values(
    ops.map((o) => ({
      compteId: compteA,
      dateOperation: instantDuJour("2024-03-10"),
      precisionDate: "jour" as const,
      montantCentimes: o.montant,
      libelleOrigine: o.libelle,
      libelleNormalise: normaliserLibelle(o.libelle),
      etat: "a_classer" as const,
      source: o.source ?? ("fichier" as const),
      importId,
      empreinte: randomUUID(),
    })),
  );
}

type Reponse = { categorie: string; confiance?: "haute" | "moyenne" | "basse" };
/** Classements pour chaque ligne « N. [sens] LIBELLÉ » : premier mot-clé de `regles` contenu dans le libellé, sinon « Achats divers ». */
function classer(message: string, regles: Record<string, Reponse>, defaut: string) {
  return [...message.matchAll(/^(\d+)\. \[[^\]]+\] (.*)$/gm)].map((m) => {
    const cle = Object.keys(regles).find((k) => m[2]!.includes(k));
    const r = cle ? regles[cle]! : { categorie: defaut };
    return { n: Number(m[1]), categorie: r.categorie, bien: "aucun", confiance: r.confiance ?? (cle ? ("haute" as const) : ("basse" as const)) };
  });
}

/** Faux Claude : note ce qu'il reçoit ; 1 000 jetons d'entrée et 100 de sortie par appel (6 000 µ$). */
function fauxClaude(regles: Record<string, Reponse> = {}, recus: string[] = []): ClientClaudeClassement {
  return {
    modele: "claude-test",
    async repondre({ utilisateur, schema }) {
      recus.push(utilisateur);
      return { reponse: schema.parse({ classements: classer(utilisateur, regles, "Achats divers") }), entree: 1000, sortie: 100 };
    },
  };
}
const COUT_APPEL = 6000;

/** Faux Ollama : note ce qu'il reçoit et classe tout en « Divers », sauf mots-clés. */
function fauxOllama(regles: Record<string, Reponse> = {}, recus: string[] = []): ClientIa {
  return {
    incorporer: async () => [],
    async discuterJson({ utilisateur, schema }) {
      recus.push(utilisateur);
      const lu = schema.safeParse({ classements: classer(utilisateur, regles, "Divers") });
      if (!lu.success) throw new ErreurIaReponseInvalide();
      return lu.data;
    },
  };
}

const groupe = (libelle: string): GroupePourIa => ({ libelleNormalise: normaliserLibelle(libelle), sens: "sortie", exemple: libelle });

describe("un lot chez Claude", () => {
  test("seul le libellé normalisé part : aucun chiffre, ni fin de carte ni date ; la consommation est comptée", async () => {
    const ref = await chargerReferentielIa();
    const recus: string[] = [];
    const issue = await deciderLotClaude(fauxClaude({ SUPERMARCHE: { categorie: "Courses" } }, recus), [groupe("Carte X1234 12/03 Supermarché Exemple"), groupe("Prlv Sepa Énergie Exemple 0098765")], ref);
    expect(recus).toEqual(["Opérations à classer :\n1. [sortie] CARTE X SUPERMARCHE EXEMPLE\n2. [sortie] PRLV SEPA ENERGIE EXEMPLE"]);
    expect(recus[0]).not.toMatch(/\d{2,}/);
    expect(issue).toMatchObject({
      type: "classe",
      decisions: [
        { categorieId: await idCategorie("Courses"), bienId: null, confiance: "haute", repli: false, parClaude: true },
        { categorieId: await idCategorie("Achats divers"), confiance: "basse", parClaude: true },
      ],
    });
    expect(await consommationDuMois()).toBe(COUT_APPEL);
  });

  test("les décisions du foyer (classeur, règles posées à la main) ne partent jamais : ni dans la consigne, ni sous les lignes", async () => {
    // Une ligne du classeur déjà classée (libellé saisi à la main) et une règle posée par un utilisateur : ce sont
    // les exemples que l'IA locale reçoit. La règle partage le mot « SUPERMARCHE » avec le groupe envoyé à Claude.
    const courses = await idCategorie("Courses");
    await db.insert(operation).values({
      compteId: compteA,
      dateOperation: instantDuJour("2022-05-01"),
      precisionDate: "mois" as const,
      montantCentimes: -1000,
      libelleOrigine: "Nounou Durand Exemple",
      libelleNormalise: normaliserLibelle("Nounou Durand Exemple"),
      categorieId: await idCategorie("Enfants et scolarité"),
      etat: "sur" as const,
      source: "classeur" as const,
      importId,
      empreinte: randomUUID(),
    });
    await db.insert(regleCategorisation).values({ motif: "CARTE SUPERMARCHE QUARTIER LAMBERT", compteId: null, sens: "sortie", categorieId: courses, origine: "classement" });
    const ref = await chargerReferentielIa();
    // Les exemples existent bien (sinon ce test ne prouverait rien).
    expect(ref.exemples?.map((e) => e.libelle).sort()).toEqual(["CARTE SUPERMARCHE QUARTIER LAMBERT", "Nounou Durand Exemple"]);

    const envois: string[] = [];
    const claude: ClientClaudeClassement = {
      modele: "claude-test",
      async repondre({ systeme, utilisateur, schema }) {
        envois.push(systeme, utilisateur);
        return { reponse: schema.parse({ classements: classer(utilisateur, {}, "Achats divers") }), entree: 1000, sortie: 100 };
      },
    };
    await deciderLotClaude(claude, [groupe("Carte Supermarché Exemple")], ref);
    const parti = envois.join("\n");
    expect(envois).toHaveLength(2);
    expect(parti).toContain("CARTE SUPERMARCHE EXEMPLE");
    expect(parti).not.toMatch(/durand/i);
    expect(parti).not.toMatch(/lambert/i);
    expect(parti).not.toContain("ce foyer y range");
    expect(parti).not.toContain("décisions du foyer");
  });

  test("un virement, un chèque ou une forme inconnue dans le lot : refus avant tout appel", async () => {
    const ref = await chargerReferentielIa();
    for (const libelle of ["VIR SEPA M Exemple", "CHEQUE 123", "Exemple SARL"]) {
      const recus: string[] = [];
      await expect(deciderLotClaude(fauxClaude({}, recus), [groupe("CARTE Supermarché Exemple"), groupe(libelle)], ref)).rejects.toThrow(/ne peut pas être envoyé/);
      expect(recus).toEqual([]);
    }
    expect(await consommationDuMois()).toBe(0);
  });

  test("un libellé qui n'est pas normalisé (chiffres, minuscules) ou qui vient du classeur : refus avant tout appel", async () => {
    const ref = await chargerReferentielIa();
    const recus: string[] = [];
    const client = fauxClaude({}, recus);
    for (const libelleNormalise of ["CARTE X1234 SUPERMARCHE", "CARTE Supermarché", "CARTE X  12/03"]) {
      await expect(deciderLotClaude(client, [{ libelleNormalise, sens: "sortie", exemple: "x" }], ref)).rejects.toThrow(/ne peut pas être envoyé/);
    }
    await expect(deciderLotClaude(client, [{ ...groupe("CARTE Supermarché Exemple"), horsReleve: true }], ref)).rejects.toThrow(/ne peut pas être envoyé/);
    expect(recus).toEqual([]);
  });

  test("plafond mensuel atteint : repli sans appel", async () => {
    await ajouterConsommation(plafondMensuel());
    const recus: string[] = [];
    expect(await deciderLotClaude(fauxClaude({}, recus), [groupe("CARTE Supermarché Exemple")], await chargerReferentielIa())).toEqual({ type: "repli", raison: "plafond" });
    expect(recus).toEqual([]);
    expect(await consommationDuMois()).toBe(plafondMensuel());
  });

  test("Claude injoignable : repli, rien n'est compté", async () => {
    const client: ClientClaudeClassement = { modele: "m", repondre: async () => Promise.reject(new ErreurClaudeIndisponible()) };
    expect(await deciderLotClaude(client, [groupe("CARTE Supermarché Exemple")], await chargerReferentielIa())).toEqual({ type: "repli", raison: "indisponible" });
    expect(await consommationDuMois()).toBe(0);
  });

  test("refus de Claude : repli, l'appel facturé est compté", async () => {
    const client: ClientClaudeClassement = { modele: "m", repondre: async () => Promise.reject(new ErreurClaudeRefus(500, 10)) };
    expect(await deciderLotClaude(client, [groupe("CARTE Supermarché Exemple")], await chargerReferentielIa())).toEqual({ type: "repli", raison: "refus" });
    expect(await consommationDuMois()).toBe(500 * 4 + 10 * 20);
  });

  test("réponse qui ne couvre qu'une partie du lot : repli de tout le lot, consommation comptée", async () => {
    const client: ClientClaudeClassement = {
      modele: "m",
      repondre: async ({ schema }) => ({ reponse: schema.parse({ classements: [{ n: 1, categorie: "Courses", bien: "aucun", confiance: "haute" }] }), entree: 1000, sortie: 100 }),
    };
    const issue = await deciderLotClaude(client, [groupe("CARTE Supermarché Exemple"), groupe("CARTE Bricolage Exemple")], await chargerReferentielIa());
    expect(issue).toEqual({ type: "repli", raison: "invalide" });
    expect(await consommationDuMois()).toBe(COUT_APPEL);
  });

  test("une erreur inattendue n'est pas avalée", async () => {
    const client: ClientClaudeClassement = { modele: "m", repondre: async () => Promise.reject(new Error("imprévu")) };
    await expect(deciderLotClaude(client, [groupe("CARTE Supermarché Exemple")], await chargerReferentielIa())).rejects.toThrow("imprévu");
  });
});

describe("tâche du worker avec Claude", () => {
  const lancer = (ia: ClientIa, claude: ClientClaudeClassement | null) =>
    creerTacheClassementIa({ ia: () => ia, claude: async () => claude }).executer({ signal: new AbortController().signal });
  const MELANGE = [
    { montant: -1000, libelle: "CARTE X1234 Supermarché Exemple" },
    { montant: -2000, libelle: "PRLV SEPA Énergie Exemple" },
    { montant: -3000, libelle: "VIR SEPA M Martin Exemple" },
    { montant: -4000, libelle: "CHEQUE 7654321" },
    { montant: -5000, libelle: "Dupont Exemple SARL" },
    { montant: 6000, libelle: "VIR CARTE Remboursement Mme Exemple" },
  ];
  const dernierAudit = async () =>
    (await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.classement_ia")).orderBy(desc(journalAudit.creeAt)).limit(1))[0]!;

  test("Claude ne reçoit que les cartes et les prélèvements ; Ollama reçoit le reste, jamais l'inverse", async () => {
    await ajouter(MELANGE);
    const pourClaude: string[] = [];
    const pourOllama: string[] = [];
    await lancer(fauxOllama({}, pourOllama), fauxClaude({ SUPERMARCHE: { categorie: "Courses" }, ENERGIE: { categorie: "Énergie et eau" } }, pourClaude));

    const envoye = pourClaude.join("\n");
    expect(envoye).toContain("CARTE X SUPERMARCHE EXEMPLE");
    expect(envoye).toContain("PRLV SEPA ENERGIE EXEMPLE");
    for (const interdit of ["MARTIN", "CHEQUE", "DUPONT", "REMBOURSEMENT", "VIR"]) expect(envoye).not.toContain(interdit);
    const local = pourOllama.join("\n");
    for (const mot of ["Martin", "CHEQUE", "Dupont", "Remboursement"]) expect(local).toContain(mot);
    expect(local).not.toMatch(/Supermarché|Énergie/);

    expect(await db.select().from(operation).where(eq(operation.etat, "a_classer"))).toEqual([]);
    const regles = await db.select().from(regleCategorisation);
    expect(regles.find((r) => r.motif === "CARTE X SUPERMARCHE EXEMPLE")).toMatchObject({ origine: "ia", confiance: "haute", categorieId: await idCategorie("Courses") });
    const audit = await dernierAudit();
    expect(audit.details).toEqual({ groupes: 6, operations: 6, replis: 0, parClaude: 2, envoyesClaude: 2 });
    expect(JSON.stringify(audit.details)).not.toMatch(/SUPERMARCHE|Martin/i);
    expect(await consommationDuMois()).toBe(COUT_APPEL);
  });

  test("une ligne du classeur (libellé saisi à la main) ne part jamais chez Claude, même si elle commence par « Carte »", async () => {
    await ajouter([
      { montant: -1000, libelle: "Carte de Mme Martin", source: "classeur" },
      // Même libellé qu'un relevé : le groupe mêle les deux sources, il reste local en entier.
      { montant: -2000, libelle: "PRLV Énergie Exemple", source: "classeur" },
      { montant: -2100, libelle: "PRLV Énergie Exemple" },
      { montant: -3000, libelle: "CARTE Supermarché Exemple" },
    ]);
    const pourClaude: string[] = [];
    const pourOllama: string[] = [];
    await lancer(fauxOllama({}, pourOllama), fauxClaude({}, pourClaude));
    expect(pourClaude).toEqual(["Opérations à classer :\n1. [sortie] CARTE SUPERMARCHE EXEMPLE"]);
    const local = pourOllama.join("\n");
    expect(local).toContain("Martin");
    expect(local).toContain("Énergie");
    expect((await dernierAudit()).details).toMatchObject({ groupes: 3, parClaude: 1, envoyesClaude: 1 });
  });

  test("le client Claude ne peut pas être obtenu (secret illisible) : Ollama classe tout, la tâche n'échoue pas", async () => {
    await ajouter(MELANGE);
    const tache = creerTacheClassementIa({ ia: () => fauxOllama(), claude: async () => Promise.reject(new Error("secret illisible")) });
    await tache.executer({ signal: new AbortController().signal });
    expect(await db.select().from(operation).where(eq(operation.etat, "a_classer"))).toEqual([]);
    expect((await dernierAudit()).details).toMatchObject({ groupes: 6, parClaude: 0, envoyesClaude: 0 });
  });

  test("lot facturé sans résultat puis Ollama en panne : au passage suivant, ces groupes ne sont pas renvoyés à Claude", async () => {
    await ajouter(MELANGE);
    let appels = 0;
    const claude: ClientClaudeClassement = { modele: "m", repondre: async () => ((appels += 1), Promise.reject(new ErreurClaudeRefus(500, 10))) };
    const ollamaEnPanne: ClientIa = { incorporer: async () => [], discuterJson: async () => Promise.reject(new ErreurIaIndisponible()) };
    let ollama = ollamaEnPanne;
    // Une seule tâche, comme dans le worker : elle se souvient des groupes que Claude a facturés sans les classer.
    const tache = creerTacheClassementIa({ ia: () => ollama, claude: async () => claude });
    const passage = () => tache.executer({ signal: new AbortController().signal });
    await expect(passage()).rejects.toThrow(MESSAGE_CLASSEMENT_IA_INJOIGNABLE);
    await expect(passage()).rejects.toThrow(MESSAGE_CLASSEMENT_IA_INJOIGNABLE);
    expect(appels).toBe(1);
    expect(await consommationDuMois()).toBe(500 * 4 + 10 * 20);
    // Ollama revient : tout est classé en local, toujours sans nouvel appel à Claude.
    ollama = fauxOllama();
    await passage();
    expect(appels).toBe(1);
    expect(await db.select().from(operation).where(eq(operation.etat, "a_classer"))).toEqual([]);
  });

  test("une erreur inattendue après un lot classé par Claude : le passage est quand même journalisé", async () => {
    await ajouter(MELANGE);
    const ollama: ClientIa = { incorporer: async () => [], discuterJson: async () => Promise.reject(new Error("imprévu")) };
    await expect(lancer(ollama, fauxClaude())).rejects.toThrow("imprévu");
    expect((await dernierAudit()).details).toMatchObject({ groupes: 2, parClaude: 2, envoyesClaude: 2 });
  });

  test("sans client Claude (variable éteinte ou clé absente) : Ollama reçoit tout, comme avant", async () => {
    await ajouter(MELANGE);
    const pourOllama: string[] = [];
    await lancer(fauxOllama({}, pourOllama), null);
    expect(pourOllama.join("\n")).toContain("Supermarché");
    expect((await dernierAudit()).details).toEqual({ groupes: 6, operations: 6, replis: 0, parClaude: 0, envoyesClaude: 0 });
    expect(await consommationDuMois()).toBe(0);
  });

  test("Claude en panne : Ollama classe aussi les cartes et les prélèvements, et Claude n'est plus tenté dans le passage", async () => {
    // 35 groupes de carte : deux lots pour Claude (30 + 5).
    await ajouter(Array.from({ length: TAILLE_LOT_CLAUDE + 5 }, (_, i) => ({ montant: -1000 - i, libelle: `CARTE Commerce ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}Q Exemple` })));
    let appels = 0;
    const claude: ClientClaudeClassement = { modele: "m", repondre: async () => ((appels += 1), Promise.reject(new ErreurClaudeIndisponible())) };
    await lancer(fauxOllama(), claude);
    expect(appels).toBe(1);
    expect(await db.select().from(operation).where(eq(operation.etat, "a_classer"))).toEqual([]);
    expect((await dernierAudit()).details).toMatchObject({ groupes: 35, parClaude: 0, envoyesClaude: 30 });
  });

  test("plafond atteint : aucun appel à Claude, tout est classé par Ollama", async () => {
    await ajouter(MELANGE);
    await ajouterConsommation(plafondMensuel());
    const pourClaude: string[] = [];
    await lancer(fauxOllama(), fauxClaude({}, pourClaude));
    expect(pourClaude).toEqual([]);
    expect(await db.select().from(operation).where(eq(operation.etat, "a_classer"))).toEqual([]);
    expect((await dernierAudit()).details).toMatchObject({ groupes: 6, parClaude: 0, envoyesClaude: 0 });
  });

  test("Ollama en panne après Claude : ce que Claude a classé reste écrit et journalisé, la tâche échoue au message fixe", async () => {
    await ajouter(MELANGE);
    const ollama: ClientIa = { incorporer: async () => [], discuterJson: async () => Promise.reject(new ErreurIaIndisponible()) };
    await expect(lancer(ollama, fauxClaude())).rejects.toThrow(MESSAGE_CLASSEMENT_IA_INJOIGNABLE);
    const restantes = await db.select().from(operation).where(eq(operation.etat, "a_classer"));
    expect(restantes.map((o) => o.libelleNormalise).sort()).toEqual(["CHEQUE", "DUPONT EXEMPLE SARL", "VIR CARTE REMBOURSEMENT MME EXEMPLE", "VIR SEPA M MARTIN EXEMPLE"]);
    expect((await dernierAudit()).details).toEqual({ groupes: 2, operations: 2, replis: 0, parClaude: 2, envoyesClaude: 2 });
  });
});

describe("essai à blanc avec Claude", () => {
  test("ne rejoue que les cartes et les prélèvements, compare avec la base et n'écrit ni règle ni opération", async () => {
    await ajouter([
      { montant: -1000, libelle: "CARTE Supermarché Exemple" },
      { montant: -1100, libelle: "CARTE Supermarché Exemple" },
      { montant: -2000, libelle: "PRLV Énergie Exemple" },
      { montant: -3000, libelle: "VIR SEPA M Martin Exemple" },
    ]);
    // Premier passage, sans Claude : tout en « Divers ».
    await creerTacheClassementIa({ ia: () => fauxOllama(), claude: async () => null }).executer({ signal: new AbortController().signal });
    const reglesAvant = await db.select().from(regleCategorisation).orderBy(regleCategorisation.motif);
    const opsAvant = await db.select().from(operation).orderBy(operation.id);
    const auditsAvant = (await db.select().from(journalAudit)).length;

    const recus: string[] = [];
    const bilan = await essayerClassementClaude(fauxClaude({ SUPERMARCHE: { categorie: "Courses" } }, recus));
    expect(recus.join("\n")).not.toContain("MARTIN");
    expect(bilan).toEqual({
      groupes: 2,
      inchanges: 0,
      replis: 0,
      parCategorie: [
        { categorie: "Achats divers", haute: 0, moyenne: 0, basse: 1 },
        { categorie: "Courses", haute: 1, moyenne: 0, basse: 0 },
      ],
      deplacements: [
        { de: "Divers", vers: "Achats divers", groupes: 1 },
        { de: "Divers", vers: "Courses", groupes: 1 },
      ],
    });
    // Claude ne reçoit pas les exemples du foyer : l'essai ne tient pas les compteurs « décision proche ».
    expect(bilan).not.toHaveProperty("avecProches");
    expect(bilan).not.toHaveProperty("diversParType");
    expect(await db.select().from(regleCategorisation).orderBy(regleCategorisation.motif)).toEqual(reglesAvant);
    expect(await db.select().from(operation).orderBy(operation.id)).toEqual(opsAvant);
    expect((await db.select().from(journalAudit)).length).toBe(auditsAvant);
    // L'essai dépense : la consommation est comptée dans le plafond.
    expect(await consommationDuMois()).toBe(COUT_APPEL);
  });

  test("`limite` s'applique après le tri des familles ; plafond atteint ou Claude injoignable : l'essai s'arrête au message fixe", async () => {
    await ajouter([
      { montant: -3000, libelle: "VIR SEPA M Martin Exemple" },
      { montant: -3100, libelle: "VIR SEPA M Martin Exemple" },
      { montant: -1000, libelle: "CARTE Supermarché Exemple" },
    ]);
    await creerTacheClassementIa({ ia: () => fauxOllama(), claude: async () => null }).executer({ signal: new AbortController().signal });
    expect((await essayerClassementClaude(fauxClaude(), { limite: 1 })).groupes).toBe(1);

    const enPanne: ClientClaudeClassement = { modele: "m", repondre: async () => Promise.reject(new ErreurClaudeIndisponible()) };
    await expect(essayerClassementClaude(enPanne)).rejects.toThrow("Claude n'a pas répondu (panne, clé refusée ou modèle inconnu) : essai interrompu.");
    await ajouterConsommation(plafondMensuel());
    await expect(essayerClassementClaude(fauxClaude())).rejects.toThrow("Le budget Claude du mois est atteint : essai interrompu.");
  });

  test("un groupe qui contient une ligne du classeur n'est pas rejoué", async () => {
    await ajouter([
      { montant: -1000, libelle: "Carte de Mme Martin", source: "classeur" },
      { montant: -3000, libelle: "CARTE Supermarché Exemple" },
    ]);
    await creerTacheClassementIa({ ia: () => fauxOllama(), claude: async () => null }).executer({ signal: new AbortController().signal });
    const recus: string[] = [];
    expect((await essayerClassementClaude(fauxClaude({}, recus))).groupes).toBe(1);
    expect(recus.join("\n")).not.toContain("MARTIN");
  });

  test("refus ou réponse incomplète : les groupes du lot sont comptés « sans réponse lisible »", async () => {
    await ajouter([{ montant: -1000, libelle: "CARTE Supermarché Exemple" }]);
    await creerTacheClassementIa({ ia: () => fauxOllama(), claude: async () => null }).executer({ signal: new AbortController().signal });
    const refus: ClientClaudeClassement = { modele: "m", repondre: async () => Promise.reject(new ErreurClaudeRefus(100, 1)) };
    expect(await essayerClassementClaude(refus)).toMatchObject({ groupes: 1, replis: 1, inchanges: 1, parCategorie: [{ categorie: "Divers", basse: 1 }] });
  });
});
