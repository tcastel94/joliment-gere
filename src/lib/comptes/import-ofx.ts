// Import d'un export OFX (spec Bloc 2 §7 « Bascule » et §8) : reconnaissance du compte par le numéro du fichier,
// bascule classeur → fichiers, dédoublonnage par (jour, montant, rang), contrôle par les soldes d'un import au suivant.
// Service pur côté serveur (l'action ne fait que l'appeler après `exigerSession()`) : il renvoie une issue simple et ne
// laisse jamais passer de message brut pour un fichier illisible. Tout s'écrit en une transaction, verrouillée par
// compte. Un solde qui ne raccorde pas annule tout (issue « ecart ») et n'enregistre, hors transaction, qu'une ligne
// `import_fichier` « echec » ; l'utilisateur peut ensuite importer quand même (`accepterEcart`) : « ecart_accepte ».
// L'écart n'est jamais journalisé (c'est un montant) : il n'est que dans `import_fichier` et dans l'issue.
// Rien n'est journalisé ni écrit dans les logs qui contienne un libellé, un montant, un nom de fichier ou un numéro
// de compte : le journal d'audit ne reçoit que des compteurs.
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { empreinteOperation } from "@/lib/comptes/empreinte";
import { instantDuJour, jourDeParis, normaliserLibelle } from "@/lib/comptes/libelle";
import { ErreurOfx, lireOfx, type OperationOfx, type ReleveOfx } from "@/lib/comptes/ofx";
import { appliquerRegles } from "@/lib/comptes/regles";
import { db } from "@/lib/db";
import { BASCULE, compteBancaire, importFichier, operation, TITULAIRES_COMPTE, TYPES_COMPTE } from "@/lib/db/schema";
import { formaterEuros } from "@/lib/montants";

export const TAILLE_MAX_RELEVE = 5 * 1024 * 1024;

export type NouveauCompte = { banque: string; libelle: string; titulaire: "commun" | "jeff" | "morgane"; type: "courant" | "epargne" };

type Controle = "ok" | "premier_import" | "non_controle" | "ecart_accepte";

export type IssueImport =
  | {
      etat: "importe";
      /** Libellé du compte. */
      compte: string;
      /** Période couverte, "AAAA-MM-JJ", jours inclus. */
      debut: string;
      fin: string;
      ajoutees: number;
      dejaConnues: number;
      ecartees: number;
      aClasser: number;
      controle: Controle;
      /** Nature du solde de fin du fichier (null : le fichier n'en donne pas) ; un solde disponible n'est pas contrôlé. */
      typeSolde: "comptable" | "disponible" | null;
    }
  | {
      etat: "compte_inconnu";
      finNumero: string /* 4 derniers caractères */;
      /** Le fichier contient des opérations d'avant la bascule (01/01/2024) : risque de doublon avec le classeur. */
      avantBascule: boolean;
    }
  | { etat: "refuse"; message: string }
  /** Le solde ne raccorde pas : rien n'est importé, sauf nouvel appel avec `accepterEcart`. */
  | { etat: "ecart"; ecartCentimes: number /* signé : solde annoncé − solde attendu */; message: string };

/** Nombre d'opérations par requête d'insertion (12 colonnes : bien en dessous de la limite de paramètres). */
const TAILLE_LOT = 500;

const MSG_TROP_LOURD = "Ce fichier est trop lourd (5 Mo au plus).";
const MSG_AUTRE_COMPTE = "Ce fichier vient d'un autre compte.";
const MSG_COMPTE_DEJA_ASSOCIE = "Ce compte est déjà associé à un autre numéro.";
const MSG_COMPTE_ABSENT = "Ce compte n'existe pas.";
const MSG_NOUVEAU_COMPTE = "Indiquez la banque, le nom, le titulaire et le type du nouveau compte.";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Compte = typeof compteBancaire.$inferSelect;
type LigneImport = typeof importFichier.$inferInsert;
type OptionsImport = { compteId?: string; nouveauCompte?: NouveauCompte; accepterEcart?: boolean };

const refuse = (message: string): IssueImport => ({ etat: "refuse", message });

/** Contrôle des soldes en échec : lève pour annuler la transaction, porte la ligne « echec » à enregistrer ensuite. */
class EchecControle extends Error {
  constructor(
    readonly ecartCentimes: number,
    readonly ligne: LigneImport,
  ) {
    super("Contrôle des soldes en échec.");
    this.name = "EchecControle";
  }
}

/** Opérations écrites par la transaction, à classer puis à journaliser une fois validées. */
type Ajout = {
  importId: string;
  operationIds: string[];
  issue: Extract<IssueImport, { etat: "importe" }>;
  lues: number;
};

/** "2024-01-31" → "2024-02-01". */
function jourSuivant(jour: string): string {
  const [a, m, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, j! + 1)).toISOString().slice(0, 10);
}

/** "2024-02-01" → "2024-01-31". */
function jourPrecedent(jour: string): string {
  const [a, m, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, j! - 1)).toISOString().slice(0, 10);
}

/** Plus petit et plus grand jour d'une liste d'opérations (les jours "AAAA-MM-JJ" se comparent comme des textes). */
function bornes(ops: OperationOfx[]): { min: string; max: string } | null {
  if (ops.length === 0) return null;
  let min = ops[0]!.jour;
  let max = min;
  for (const o of ops) {
    if (o.jour < min) min = o.jour;
    if (o.jour > max) max = o.jour;
  }
  return { min, max };
}

const estControle = (c: string): c is Controle =>
  c === "ok" || c === "premier_import" || c === "non_controle" || c === "ecart_accepte";

/**
 * Message d'un écart de solde. `ecartCentimes` = solde annoncé par la banque − solde attendu (solde de référence +
 * opérations connues de la base) : écart < 0 → solde annoncé inférieur, écart > 0 → supérieur. Le sens ne dit pas
 * quelle opération manque (une sortie absente et une entrée en trop donnent le même signe) : la phrase reste neutre.
 * X est la valeur absolue de l'écart ; le message ne contient aucune autre donnée du fichier.
 */
export function messageEcart(ecartCentimes: number): string {
  const sens = ecartCentimes < 0 ? "inférieur" : "supérieur";
  return (
    "Le solde ne raccorde pas avec le relevé précédent. " +
    `Le solde annoncé par la banque est ${sens} de ${formaterEuros(Math.abs(ecartCentimes))} à celui que donnent les opérations connues. ` +
    "Refaites un export dont la période recouvre celle du précédent, ou importez quand même : l'écart restera signalé."
  );
}

/** Import du même fichier (même sha256) déjà réussi, ou null. Une ligne « echec » ne compte pas. */
async function importReussi(executant: Tx | typeof db, sha256: string) {
  const [ligne] = await executant
    .select()
    .from(importFichier)
    .where(and(eq(importFichier.sha256, sha256), ne(importFichier.controle, "echec")));
  return ligne ?? null;
}

/** Issue d'un fichier déjà importé : rien n'est relu, le compte rendu reprend les compteurs enregistrés. */
async function issueDejaImporte(
  executant: Tx | typeof db,
  ligne: typeof importFichier.$inferSelect,
  options: OptionsImport,
): Promise<IssueImport> {
  if (options.compteId && ligne.compteId !== options.compteId) return refuse(MSG_AUTRE_COMPTE);
  const [compte] = ligne.compteId
    ? await executant.select({ libelle: compteBancaire.libelle }).from(compteBancaire).where(eq(compteBancaire.id, ligne.compteId))
    : [];
  return {
    etat: "importe",
    compte: compte?.libelle ?? "",
    debut: jourDeParis(ligne.debutAt),
    fin: jourDeParis(ligne.finAt),
    ajoutees: 0,
    dejaConnues: ligne.importees + ligne.dejaConnues,
    ecartees: ligne.ecartees,
    aClasser: 0,
    controle: estControle(ligne.controle) ? ligne.controle : "non_controle",
    typeSolde: ligne.typeSolde ?? null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nouveauCompteValide(n: NouveauCompte): boolean {
  return (
    n.banque.trim() !== "" &&
    n.libelle.trim() !== "" &&
    (TITULAIRES_COMPTE as readonly string[]).includes(n.titulaire) &&
    (TYPES_COMPTE as readonly string[]).includes(n.type)
  );
}

/**
 * Compte du relevé, verrouillé (`for update`) jusqu'à la fin de la transaction : deux imports d'un même compte ne
 * calculent jamais leurs rangs ni leur contrôle en même temps. Renvoie une issue quand l'import s'arrête là.
 */
async function resoudreCompte(
  tx: Tx,
  releve: ReleveOfx,
  options: OptionsImport,
): Promise<{ compte: Compte; cree: boolean } | { issue: IssueImport }> {
  const identifiant = releve.identifiantCompte;
  const [connu] = await tx.select().from(compteBancaire).where(eq(compteBancaire.identifiantOfx, identifiant)).for("update");
  if (connu) {
    if (options.compteId && options.compteId !== connu.id) return { issue: refuse(MSG_AUTRE_COMPTE) };
    return { compte: connu, cree: false };
  }

  if (options.compteId) {
    if (!UUID.test(options.compteId)) return { issue: refuse(MSG_COMPTE_ABSENT) };
    const [choisi] = await tx.select().from(compteBancaire).where(eq(compteBancaire.id, options.compteId)).for("update");
    if (!choisi) return { issue: refuse(MSG_COMPTE_ABSENT) };
    // Rattaché à ce fichier entre-temps par un dépôt simultané : c'est bien le compte du relevé.
    if (choisi.identifiantOfx === identifiant) return { compte: choisi, cree: false };
    if (choisi.identifiantOfx !== null) return { issue: refuse(MSG_COMPTE_DEJA_ASSOCIE) };
    await tx.update(compteBancaire).set({ identifiantOfx: identifiant }).where(eq(compteBancaire.id, choisi.id));
    return { compte: { ...choisi, identifiantOfx: identifiant }, cree: false };
  }

  if (options.nouveauCompte) {
    const n = options.nouveauCompte;
    if (!nouveauCompteValide(n)) return { issue: refuse(MSG_NOUVEAU_COMPTE) };
    // Suivi depuis la première opération gardée : un compte neuf n'a pas de classeur, rien n'est écarté.
    const premierJour = bornes(releve.operations)?.min ?? releve.debut ?? releve.solde!.jour;
    const [cree] = await tx
      .insert(compteBancaire)
      .values({
        banque: n.banque.trim(),
        libelle: n.libelle.trim(),
        titulaire: n.titulaire,
        type: n.type,
        identifiantOfx: identifiant,
        suiviDepuis: instantDuJour(premierJour),
      })
      .onConflictDoNothing({ target: compteBancaire.identifiantOfx })
      .returning();
    if (cree) return { compte: cree, cree: true };
    // Créé entre-temps par un dépôt simultané du même compte : on reprend celui-là, verrouillé.
    const [autre] = await tx.select().from(compteBancaire).where(eq(compteBancaire.identifiantOfx, identifiant)).for("update");
    if (autre) return { compte: autre, cree: false };
  }

  const numero = identifiant.slice(identifiant.indexOf(":") + 1);
  const avantBascule = releve.operations.some((o) => instantDuJour(o.jour) < BASCULE);
  return { issue: { etat: "compte_inconnu", finNumero: numero.slice(-4), avantBascule } };
}

export type CompteARattacher = { id: string; libelle: string; banque: string; classeur: boolean };

/**
 * Comptes proposés à la question « À quel compte appartient ce relevé ? » : encore sans numéro et OUVERTS (sans
 * clôture, ou clôture à venir ; mineur 6 : un compte fermé n'a plus de relevé), triés par libellé. `classeur` : le
 * compte porte des opérations du classeur (l'écran prévient alors qu'un fichier d'avant 2024 associé à un « Nouveau
 * compte » compterait ces mois deux fois).
 */
export async function comptesARattacher(): Promise<CompteARattacher[]> {
  const lignes = await db
    .select({
      id: compteBancaire.id,
      libelle: compteBancaire.libelle,
      banque: compteBancaire.banque,
      // Colonne qualifiée à la main : dans une sous-requête, Drizzle écrirait `"id"` seul (celui de `operation`).
      classeur: sql<boolean>`exists (select 1 from operation o where o.compte_id = "compte_bancaire"."id" and o.source = 'classeur')`,
    })
    .from(compteBancaire)
    .where(and(isNull(compteBancaire.identifiantOfx), or(isNull(compteBancaire.closAt), gt(compteBancaire.closAt, sql`now()`))))
    .orderBy(asc(compteBancaire.libelle), asc(compteBancaire.id));
  return lignes;
}

/** Nombre d'opérations de source `fichier` déjà en base pour ce compte, par clé "jour|montant", sur la période. */
async function dejaEnBase(tx: Tx, compteId: string, min: string, max: string): Promise<Map<string, number>> {
  const lignes = await tx
    .select({ date: operation.dateOperation, montant: operation.montantCentimes, n: sql<number>`count(*)::int` })
    .from(operation)
    .where(
      and(
        eq(operation.compteId, compteId),
        eq(operation.source, "fichier"),
        gte(operation.dateOperation, instantDuJour(min)),
        lt(operation.dateOperation, instantDuJour(jourSuivant(max))),
      ),
    )
    .groupBy(operation.dateOperation, operation.montantCentimes);
  const parCle = new Map<string, number>();
  for (const l of lignes) {
    const cle = `${jourDeParis(l.date)}|${l.montant}`;
    parCle.set(cle, (parCle.get(cle) ?? 0) + l.n);
  }
  return parCle;
}

/**
 * Contrôle par les soldes (spec §8.2) : solde comptable A du dernier import de référence antérieur + opérations du
 * compte (toutes sources) des jours ]A, B] = solde B du fichier, au centime. Un import « écart accepté » sert de
 * référence comme les autres (son solde est celui de la banque). Renvoie le résultat, ou l'écart non nul, signé :
 * solde annoncé − solde attendu.
 *
 * Opérations inscrites après coup (revue finale I-6) : le solde A est pris au moment de l'export ; une opération
 * inscrite plus tard, mais datée d'un jour déjà exporté, n'y figure pas et arrive dans le fichier suivant. Sont donc
 * ajoutées à l'attendu les opérations INSÉRÉES PAR CET IMPORT (`importId`) dont le jour est dans la période du relevé
 * de référence, de son premier jour à A compris. Celles d'avant cette période ne le sont pas : elles comblent un passé
 * jamais exporté, que le solde A contenait déjà. Un vrai trou après A reste un écart.
 */
async function controlerSoldes(
  tx: Tx,
  compteId: string,
  solde: ReleveOfx["solde"],
  importId: string,
): Promise<"ok" | "premier_import" | "non_controle" | { ecart: number }> {
  if (!solde || solde.type === "disponible") return "non_controle";
  const [precedent] = await tx
    .select({ centimes: importFichier.soldeFinCentimes, at: importFichier.soldeFinAt, debut: importFichier.debutAt })
    .from(importFichier)
    .where(
      and(
        eq(importFichier.compteId, compteId),
        eq(importFichier.typeSolde, "comptable"),
        inArray(importFichier.controle, ["ok", "premier_import", "ecart_accepte"]),
        isNotNull(importFichier.soldeFinCentimes),
        lt(importFichier.soldeFinAt, instantDuJour(solde.jour)),
      ),
    )
    .orderBy(desc(importFichier.soldeFinAt), desc(importFichier.creeAt))
    .limit(1);
  if (!precedent?.at || precedent.centimes === null) return "premier_import";
  const lendemainDeA = instantDuJour(jourSuivant(jourDeParis(precedent.at)));

  const [{ somme } = { somme: "0" }] = await tx
    .select({ somme: sql<string>`coalesce(sum(${operation.montantCentimes}), 0)::bigint` })
    .from(operation)
    .where(
      and(
        eq(operation.compteId, compteId),
        gte(operation.dateOperation, lendemainDeA),
        lt(operation.dateOperation, instantDuJour(jourSuivant(solde.jour))),
      ),
    );
  const [{ tardives } = { tardives: "0" }] = await tx
    .select({ tardives: sql<string>`coalesce(sum(${operation.montantCentimes}), 0)::bigint` })
    .from(operation)
    .where(
      and(
        eq(operation.importId, importId),
        gte(operation.dateOperation, precedent.debut),
        lt(operation.dateOperation, lendemainDeA),
      ),
    );
  const sommeCentimes = Number(somme) + Number(tardives);
  if (!Number.isSafeInteger(sommeCentimes)) throw new Error("Somme des opérations hors des entiers sûrs.");
  const ecart = solde.centimes - (precedent.centimes + sommeCentimes);
  return ecart === 0 ? "ok" : { ecart };
}

/** Tout l'import d'un relevé lu, dans une transaction. */
async function importerDansTransaction(
  tx: Tx,
  releve: ReleveOfx,
  sha256: string,
  utilisateurId: string,
  options: OptionsImport,
): Promise<{ issue: IssueImport } | { ajout: Ajout }> {
  const resolu = await resoudreCompte(tx, releve, options);
  if ("issue" in resolu) return resolu;
  const { compte, cree } = resolu;

  // Revérifié sous le verrou du compte : un dépôt simultané du même fichier a pu se terminer entre-temps.
  const deja = await importReussi(tx, sha256);
  if (deja) return { issue: await issueDejaImporte(tx, deja, options) };

  // Bascule : un compte couvert par le classeur ne reçoit du fichier que les opérations à partir de 2024.
  const [classeur] = cree
    ? []
    : await tx
        .select({ id: operation.id })
        .from(operation)
        .where(and(eq(operation.compteId, compte.id), eq(operation.source, "classeur")))
        .limit(1);
  const instants = new Map<string, Date>();
  const instant = (jour: string) => {
    let d = instants.get(jour);
    if (!d) instants.set(jour, (d = instantDuJour(jour)));
    return d;
  };
  const gardees = classeur ? releve.operations.filter((o) => instant(o.jour) >= BASCULE) : releve.operations;
  const ecartees = releve.operations.length - gardees.length;

  // Période couverte : celle annoncée par le fichier, sinon celle de ses opérations, sinon le jour du solde.
  // `finAt` est l'instant de minuit du dernier jour : ce jour est couvert en entier (borne incluse). Le jour du dépôt
  // n'est jamais compté couvert (revue finale I-5) : la journée n'est pas finie, une opération peut encore y être
  // inscrite ; la fin est donc au plus la veille du dépôt, en heure de Paris.
  const b = bornes(releve.operations);
  const debut = releve.debut ?? b?.min ?? releve.solde!.jour;
  const finAnnoncee = releve.fin ?? b?.max ?? releve.solde!.jour;
  const veilleDuDepot = jourPrecedent(jourDeParis(new Date()));
  const fin = finAnnoncee < veilleDuDepot ? finAnnoncee : veilleDuDepot;

  const ligne: LigneImport = {
    sha256,
    type: "ofx",
    compteId: compte.id,
    debutAt: instantDuJour(debut),
    finAt: instantDuJour(fin),
    lues: releve.operations.length,
    importees: 0,
    dejaConnues: 0,
    ecartees,
    soldeFinCentimes: releve.solde?.centimes ?? null,
    soldeFinAt: releve.solde ? instantDuJour(releve.solde.jour) : null,
    typeSolde: releve.solde?.type ?? null,
    // Provisoire : remplacé par le résultat du contrôle avant la fin de la transaction.
    controle: "non_controle",
    utilisateurId,
  };
  // Une ligne « echec » laissée par un dépôt précédent du même fichier est reprise (sha256 unique).
  const [enregistre] = await tx
    .insert(importFichier)
    .values(ligne)
    .onConflictDoUpdate({ target: importFichier.sha256, set: { ...ligne, creeAt: new Date() }, setWhere: eq(importFichier.controle, "echec") })
    .returning({ id: importFichier.id });
  if (!enregistre) throw new Error("Import du même fichier déjà enregistré.");
  const importId = enregistre.id;

  // Dédoublonnage (§8.3) : pour chaque (jour, montant) du fichier, les m premières occurrences sont déjà connues ;
  // les suivantes reçoivent les rangs m+1…n, dans l'ordre du fichier.
  const bg = bornes(gardees);
  const connues = bg ? await dejaEnBase(tx, compte.id, bg.min, bg.max) : new Map<string, number>();
  const vues = new Map<string, number>();
  const aInserer: (typeof operation.$inferInsert)[] = [];
  for (const o of gardees) {
    const cle = `${o.jour}|${o.montantCentimes}`;
    const rang = (vues.get(cle) ?? 0) + 1;
    vues.set(cle, rang);
    if (rang <= (connues.get(cle) ?? 0)) continue;
    aInserer.push({
      compteId: compte.id,
      dateOperation: instant(o.jour),
      precisionDate: "jour",
      montantCentimes: o.montantCentimes,
      libelleOrigine: o.libelle,
      libelleNormalise: normaliserLibelle(o.libelle),
      etat: "a_classer",
      source: "fichier",
      importId,
      empreinte: empreinteOperation(compte.id, o.jour, o.montantCentimes, rang),
      identifiantBancaire: o.identifiantBancaire,
    });
  }
  const operationIds: string[] = [];
  for (let i = 0; i < aInserer.length; i += TAILLE_LOT) {
    const inserees = await tx
      .insert(operation)
      .values(aInserer.slice(i, i + TAILLE_LOT))
      .onConflictDoNothing({ target: operation.empreinte })
      .returning({ id: operation.id });
    operationIds.push(...inserees.map((r) => r.id));
  }
  const ajoutees = operationIds.length;
  const dejaConnues = gardees.length - ajoutees;

  const resultatControle = await controlerSoldes(tx, compte.id, releve.solde, importId);
  let controle: Controle;
  let ecartCentimes: number | null = null;
  if (typeof resultatControle === "string") {
    controle = resultatControle;
  } else if (options.accepterEcart) {
    // Confirmé par l'utilisateur : importé, l'écart reste enregistré et le solde devient la nouvelle référence.
    controle = "ecart_accepte";
    ecartCentimes = resultatControle.ecart;
  } else {
    // L'échec est rattaché au compte, sauf s'il vient d'être créé (sa création est annulée avec le reste).
    throw new EchecControle(resultatControle.ecart, {
      ...ligne,
      compteId: cree ? null : compte.id,
      dejaConnues,
      controle: "echec",
      ecartCentimes: resultatControle.ecart,
    });
  }
  await tx
    .update(importFichier)
    .set({ importees: ajoutees, dejaConnues, controle, ecartCentimes })
    .where(eq(importFichier.id, importId));

  return {
    ajout: {
      importId,
      operationIds,
      lues: releve.operations.length,
      issue: {
        etat: "importe",
        compte: compte.libelle,
        debut,
        fin,
        ajoutees,
        dejaConnues,
        ecartees,
        aClasser: 0,
        controle,
        typeSolde: releve.solde?.type ?? null,
      },
    },
  };
}

/** Enregistre (hors transaction) l'import refusé par le contrôle, sans écraser un import réussi du même fichier. */
async function enregistrerEchec(ligne: LigneImport): Promise<string | undefined> {
  const [r] = await db
    .insert(importFichier)
    .values(ligne)
    .onConflictDoUpdate({ target: importFichier.sha256, set: { ...ligne, creeAt: new Date() }, setWhere: eq(importFichier.controle, "echec") })
    .returning({ id: importFichier.id });
  return r?.id;
}

/**
 * Importe un relevé OFX. `options.compteId` rattache un compte encore sans numéro ; `options.nouveauCompte` le crée.
 * Sans option, un compte inconnu donne `compte_inconnu` (rien n'est écrit) pour que l'utilisateur choisisse.
 */
export async function importerOfx(octets: Buffer, utilisateurId: string, options: OptionsImport = {}): Promise<IssueImport> {
  if (octets.length > TAILLE_MAX_RELEVE) return refuse(MSG_TROP_LOURD);
  const sha256 = createHash("sha256").update(octets).digest("hex");

  const deja = await importReussi(db, sha256);
  if (deja) return issueDejaImporte(db, deja, options);

  let releve: ReleveOfx;
  try {
    releve = lireOfx(octets);
  } catch (e) {
    if (e instanceof ErreurOfx) return refuse(e.message);
    throw e;
  }

  let resultat: { issue: IssueImport } | { ajout: Ajout };
  try {
    resultat = await db.transaction((tx) => importerDansTransaction(tx, releve, sha256, utilisateurId, options));
  } catch (e) {
    if (!(e instanceof EchecControle)) throw e;
    const importId = await enregistrerEchec(e.ligne);
    await journaliser({
      utilisateurId,
      action: "comptes.import",
      cible: importId,
      details: { lues: releve.operations.length, ajoutees: 0, controle: "echec" },
    });
    return { etat: "ecart", ecartCentimes: e.ecartCentimes, message: messageEcart(e.ecartCentimes) };
  }
  if ("issue" in resultat) return resultat.issue;

  const { importId, operationIds, issue, lues } = resultat.ajout;
  if (operationIds.length > 0) await appliquerRegles(operationIds);
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(operation)
    .where(and(eq(operation.importId, importId), eq(operation.etat, "a_classer")));
  const final = { ...issue, aClasser: n };
  await journaliser({
    utilisateurId,
    action: "comptes.import",
    cible: importId,
    details: {
      lues,
      ajoutees: final.ajoutees,
      dejaConnues: final.dejaConnues,
      ecartees: final.ecartees,
      aClasser: final.aClasser,
      controle: final.controle,
    },
  });
  return final;
}
