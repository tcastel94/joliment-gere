// Règles de classement des opérations bancaires (spec §9.1, sans IA) : application des règles aux opérations
// `a_classer`, regroupement des opérations à classer par libellé normalisé, classement d'un groupe d'un geste et
// reclassement d'une opération (avec correction « pour les semblables »).
//
// Correspondance (amendement du 04/12/2026, revue finale C-1) : une règle correspond si le libellé normalisé de
// l'opération est ÉGAL à son motif (jamais « contient ») et si chaque condition est vraie : compte, sens (entrée si le
// montant est > 0, sortie s'il est < 0) et fourchette de montant (valeur absolue en centimes, bornes incluses). Un
// motif n'est jamais vide (vérifié ici et par la base) : les opérations sans libellé se classent à la main.
//
// Ordre entre les règles d'un même motif (revue finale I-2), explicite et total, de la plus forte à la plus faible :
//   1. règle à fourchette de montant (montant exact) ;
//   2. règle propre à un compte (posée par un virement confirmé) ;
//   3. règle générale (tous les comptes).
// À sorte égale, une règle avec un sens l'emporte sur une règle sans sens (les règles posées par l'appli ont toutes un
// sens). Rang = 4 × fourchette + 2 × compte + 1 × sens. Deux règles de même rang qui s'appliquent avec des cibles
// différentes (deux fourchettes qui se chevauchent) se contredisent : l'opération reste `a_classer`. Une opération déjà
// `sur` n'est jamais modifiée par une règle.
//
// Identité d'une règle : (motif, compte, sens, montant min, montant max), conditions absentes comprises ; la base en
// garantit l'unicité (`regle_categorisation_identite`) et `poserRegle` écrit en `insert … on conflict do update`.
// Crédit de la cible : absent (undefined) = garder (celui de l'opération, celui de la règle existante), `null` = retirer.
//
// Classement automatique (amendement du 09/12/2026) : une règle d'origine `ia` est une règle générale (motif + sens)
// posée par la tâche « classement-ia », jamais par-dessus une règle existante. Les opérations qu'elle classe sont
// marquées `classeeParIa` (à relire). Toute décision humaine sur le même motif reprend la main : la règle perd son
// origine `ia` et sa certitude, et les opérations encore marquées prennent la cible choisie (`reprendreOperationsIa`).
//
// Performance : les règles sont chargées une fois et rangées par motif, la correspondance se fait en mémoire et les
// mises à jour sont groupées par cible (une requête par cible et par paquet d'identifiants, jamais une par opération).
// Aucun libellé ni montant n'est écrit dans les logs ni dans le journal d'audit (compteurs et identifiants seulement).
import { and, desc, eq, gt, inArray, lt, sql, type SQL } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { db } from "@/lib/db";
import { operation, regleCategorisation } from "@/lib/db/schema";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Regle = typeof regleCategorisation.$inferSelect;
type Sens = "entree" | "sortie";

/**
 * Ce que l'on attribue à une opération : catégorie, bien et crédit éventuels. `creditId` absent (undefined) garde le
 * crédit actuel (de l'opération, ou de la règle existante) ; `null` le retire ; un identifiant le pose.
 */
export type Cible = { categorieId: string; bienId: string | null; creditId?: string | null };

export type GroupeAClasser = {
  /** Libellé normalisé du groupe ; "" pour le groupe « Sans libellé » (libellés faits de chiffres). */
  libelleNormalise: string;
  sens: Sens;
  nombre: number;
  totalCentimes: number;
  premier: Date;
  dernier: Date;
  /** Un libellé d'origine du groupe, pour que l'utilisateur reconnaisse la ligne. */
  exemple: string;
};

type IssueRegle = "creee" | "mise_a_jour" | "inchangee";

/** Taille maximale d'une liste d'identifiants dans une requête (bien en dessous de la limite de paramètres de PostgreSQL). */
const PAQUET = 5_000;

const sensDe = (montantCentimes: number): Sens | null => (montantCentimes > 0 ? "entree" : montantCentimes < 0 ? "sortie" : null);

const cleCible = (c: { categorieId: string; bienId: string | null; creditId: string | null }) =>
  `${c.categorieId}|${c.bienId ?? ""}|${c.creditId ?? ""}`;

/** Rang d'une règle (voir l'en-tête) : fourchette de montant (4), puis compte (2), puis sens (1). */
const rang = (r: Regle): number =>
  (r.montantMinCentimes !== null || r.montantMaxCentimes !== null ? 4 : 0) + (r.compteId !== null ? 2 : 0) + (r.sens !== null ? 1 : 0);

type OpALire = { id: string; compteId: string; montantCentimes: number; libelleNormalise: string };

function correspond(r: Regle, o: Pick<OpALire, "compteId" | "montantCentimes" | "libelleNormalise">): boolean {
  if (r.motif === "" || o.libelleNormalise !== r.motif) return false;
  if (r.compteId !== null && r.compteId !== o.compteId) return false;
  if (r.sens !== null && r.sens !== sensDe(o.montantCentimes)) return false;
  const absolu = Math.abs(o.montantCentimes);
  if (r.montantMinCentimes !== null && absolu < r.montantMinCentimes) return false;
  if (r.montantMaxCentimes !== null && absolu > r.montantMaxCentimes) return false;
  return true;
}

/** Règles qui s'appliquent à l'opération et ont le rang le plus fort (en général une seule). */
function reglesDuPlusFortRang(regles: Regle[], o: Pick<OpALire, "compteId" | "montantCentimes" | "libelleNormalise">): Regle[] {
  let meilleures: Regle[] = [];
  for (const r of regles) {
    if (!correspond(r, o)) continue;
    const c = meilleures[0] ? rang(r) - rang(meilleures[0]) : 1;
    if (c > 0) meilleures = [r];
    else if (c === 0) meilleures.push(r);
  }
  return meilleures;
}

/** Règle gagnante pour une opération ; `null` si aucune ne s'applique, ou si celles du plus fort rang se contredisent. */
function regleGagnante(regles: Regle[], o: OpALire): Regle | null {
  const [premiere, ...autres] = reglesDuPlusFortRang(regles, o);
  if (!premiere) return null;
  return autres.every((r) => cleCible(r) === cleCible(premiere)) ? premiere : null;
}

const paquets = <T>(liste: T[]): T[][] => {
  const r: T[][] = [];
  for (let i = 0; i < liste.length; i += PAQUET) r.push(liste.slice(i, i + PAQUET));
  return r;
};

/** Applique les règles aux opérations données (celles qui sont `a_classer` seulement) ; renvoie le nombre classé. */
async function appliquerReglesTx(tx: Tx, operationIds: string[]): Promise<number> {
  if (operationIds.length === 0) return 0;
  const regles = await tx.select().from(regleCategorisation);
  if (regles.length === 0) return 0;
  // Correspondance par égalité : seules les règles du motif égal au libellé sont examinées.
  const parMotif = new Map<string, Regle[]>();
  for (const r of regles) parMotif.set(r.motif, [...(parMotif.get(r.motif) ?? []), r]);

  const parCible = new Map<string, { cible: Regle; ids: string[] }>();
  for (const lot of paquets(operationIds)) {
    const ops = await tx
      .select({ id: operation.id, compteId: operation.compteId, montantCentimes: operation.montantCentimes, libelleNormalise: operation.libelleNormalise })
      .from(operation)
      .where(and(inArray(operation.id, lot), eq(operation.etat, "a_classer")));
    for (const o of ops) {
      const gagnante = regleGagnante(parMotif.get(o.libelleNormalise) ?? [], o);
      if (!gagnante) continue;
      // Les opérations classées par une règle de l'IA sont marquées : la clé sépare donc aussi les deux origines.
      const cle = `${cleCible(gagnante)}|${gagnante.origine === "ia" ? "ia" : ""}`;
      const entree = parCible.get(cle) ?? { cible: gagnante, ids: [] };
      entree.ids.push(o.id);
      parCible.set(cle, entree);
    }
  }

  let classees = 0;
  for (const { cible, ids } of parCible.values()) {
    for (const lot of paquets(ids)) {
      // `etat = a_classer` rappelé : une opération classée entre-temps n'est jamais écrasée. Une règle sans crédit
      // garde celui de l'opération (rattachée à un crédit alors qu'elle était encore à classer).
      const faites = await tx
        .update(operation)
        .set({
          categorieId: cible.categorieId,
          bienId: cible.bienId,
          creditId: cible.creditId ?? sql`${operation.creditId}`,
          etat: "sur",
          classeeParIa: cible.origine === "ia",
        })
        .where(and(inArray(operation.id, lot), eq(operation.etat, "a_classer")))
        .returning({ id: operation.id });
      classees += faites.length;
    }
  }
  return classees;
}

/** Applique les règles de classement aux opérations données ; renvoie le nombre d'opérations classées. */
export async function appliquerRegles(operationIds: string[]): Promise<number> {
  return db.transaction((tx) => appliquerReglesTx(tx, operationIds));
}

/**
 * Groupes d'opérations `a_classer` par (libellé normalisé, sens), du plus nombreux au plus petit. Les opérations dont
 * le libellé normalisé est vide forment un groupe par sens (libellé normalisé "", affiché « Sans libellé »).
 */
export async function groupesAClasser(): Promise<GroupeAClasser[]> {
  const sens = sql<Sens>`case when ${operation.montantCentimes} > 0 then 'entree' else 'sortie' end`;
  const lignes = await db
    .select({
      libelleNormalise: operation.libelleNormalise,
      sens,
      nombre: sql<number>`count(*)::int`,
      totalCentimes: sql<string>`sum(${operation.montantCentimes})::bigint`,
      premier: sql<Date>`min(${operation.dateOperation})`,
      dernier: sql<Date>`max(${operation.dateOperation})`,
      exemple: sql<string>`min(${operation.libelleOrigine})`,
    })
    .from(operation)
    .where(and(eq(operation.etat, "a_classer"), sql`${operation.montantCentimes} <> 0`))
    .groupBy(operation.libelleNormalise, sens)
    .orderBy(desc(sql`count(*)`), operation.libelleNormalise, sens);
  return lignes.map((l) => {
    const totalCentimes = Number(l.totalCentimes);
    if (!Number.isSafeInteger(totalCentimes)) throw new Error("Total d'un groupe hors des entiers sûrs.");
    return { ...l, totalCentimes, premier: new Date(l.premier), dernier: new Date(l.dernier) };
  });
}

/**
 * Règle à poser : motif (libellé normalisé entier d'une opération, jamais vide), compte (`null` = tous), sens (`null` =
 * les deux), cible, origine et, facultatif, `montantCentimes` : montant exact (valeur absolue, en centimes),
 * enregistré comme une fourchette dont les deux bornes sont égales. Sans montant, la règle n'a pas de fourchette.
 */
type RegleAPoser = {
  motif: string;
  compteId: string | null;
  sens: Sens | null;
  cible: Cible;
  origine: "classement" | "correction";
  montantCentimes?: number;
};

/**
 * Pose la règle (identité : motif, compte, sens, fourchette) en une écriture `insert … on conflict do update` : créée
 * si elle n'existe pas ; mise à jour si elle existe avec une autre cible (l'utilisateur vient d'en décider autrement) ;
 * sinon rien. Crédit absent de la cible : `null` pour une règle créée, celui de la règle existante sinon. Refuse un
 * motif vide (une telle règle s'appliquerait à toutes les opérations sans libellé).
 */
async function poserRegle(tx: Tx, r: RegleAPoser): Promise<IssueRegle> {
  if (r.motif === "") throw new Error("Une règle de classement ne peut pas avoir un motif vide.");
  const montant = r.montantCentimes ?? null;
  const t = regleCategorisation;
  const creditGarde = r.cible.creditId === undefined;
  const [ecrite] = await tx
    .insert(t)
    .values({
      motif: r.motif,
      compteId: r.compteId,
      sens: r.sens,
      montantMinCentimes: montant,
      montantMaxCentimes: montant,
      categorieId: r.cible.categorieId,
      bienId: r.cible.bienId,
      creditId: r.cible.creditId ?? null,
      origine: r.origine,
    })
    .onConflictDoUpdate({
      target: [t.motif, t.compteId, t.sens, t.montantMinCentimes, t.montantMaxCentimes],
      set: {
        categorieId: sql`excluded.categorie_id`,
        bienId: sql`excluded.bien_id`,
        ...(creditGarde ? {} : { creditId: sql`excluded.credit_id` }),
        // Une règle de l'IA reprise par un utilisateur devient la sienne.
        origine: sql`case when ${t.origine} = 'ia' then excluded.origine else ${t.origine} end`,
        confiance: null,
      },
      // Rien n'est écrit (et rien n'est renvoyé) si la cible est déjà celle-là, sauf pour une règle de l'IA : même
      // inchangée, elle vient d'être confirmée.
      setWhere: sql`${t.origine} = 'ia' or (${t.categorieId}, ${t.bienId}${creditGarde ? sql`` : sql`, ${t.creditId}`}) is distinct from
        (excluded.categorie_id, excluded.bien_id${creditGarde ? sql`` : sql`, excluded.credit_id`})`,
    })
    .returning({ creee: sql<boolean>`xmax = 0` });
  // Règle générale décidée par un utilisateur : les opérations que l'IA avait classées sous ce libellé la suivent.
  if (r.compteId === null && montant === null && r.sens !== null) await reprendreOperationsIa(tx, r.motif, r.sens, r.cible);
  if (!ecrite) return "inchangee";
  return ecrite.creee ? "creee" : "mise_a_jour";
}

/**
 * Décision humaine sur un libellé : les opérations que l'IA avait classées sous ce motif et ce sens (encore marquées
 * `classeeParIa`) prennent la cible et perdent la marque. Crédit absent de la cible : chacune garde le sien. Renvoie
 * le nombre d'opérations reprises.
 */
export async function reprendreOperationsIa(tx: Tx, motif: string, sens: Sens, cible: Cible): Promise<number> {
  const reprises = await tx
    .update(operation)
    .set({
      categorieId: cible.categorieId,
      bienId: cible.bienId,
      ...(cible.creditId === undefined ? {} : { creditId: cible.creditId }),
      classeeParIa: false,
    })
    .where(and(eq(operation.classeeParIa, true), eq(operation.libelleNormalise, motif), conditionSens(sens)))
    .returning({ id: operation.id });
  return reprises.length;
}

/**
 * Pose la règle générale décidée par l'IA pour un groupe (motif + sens) et l'applique aux opérations `a_classer` de ce
 * groupe, qui sont marquées `classeeParIa`. `on conflict do nothing` : une règle existante de même identité n'est
 * jamais écrasée (rien n'est alors classé, renvoie 0). Renvoie le nombre d'opérations classées.
 */
export async function poserRegleIa(
  tx: Tx,
  r: { motif: string; sens: Sens; categorieId: string; bienId: string | null; confiance: "haute" | "moyenne" | "basse" },
): Promise<number> {
  if (r.motif === "") throw new Error("Une règle de classement ne peut pas avoir un motif vide.");
  const t = regleCategorisation;
  const [posee] = await tx
    .insert(t)
    .values({ motif: r.motif, compteId: null, sens: r.sens, categorieId: r.categorieId, bienId: r.bienId, creditId: null, origine: "ia", confiance: r.confiance })
    .onConflictDoNothing({ target: [t.motif, t.compteId, t.sens, t.montantMinCentimes, t.montantMaxCentimes] })
    .returning({ id: t.id });
  if (!posee) return 0;
  return appliquerReglesTx(tx, await candidates(tx, null, r.sens, r.motif, null));
}

/** Opérations `a_classer` du motif (égalité du libellé normalisé), et du compte, du sens et du montant donnés s'ils le sont. */
async function candidates(tx: Tx, compteId: string | null, sens: Sens | null, motif: string, montant: number | null): Promise<string[]> {
  const lignes = await tx
    .select({ id: operation.id })
    .from(operation)
    .where(
      and(
        eq(operation.etat, "a_classer"),
        eq(operation.libelleNormalise, motif),
        compteId === null ? undefined : eq(operation.compteId, compteId),
        sens === null ? undefined : sens === "entree" ? gt(operation.montantCentimes, 0) : lt(operation.montantCentimes, 0),
        montant === null ? undefined : sql`abs(${operation.montantCentimes}) = ${montant}`,
      ),
    );
  return lignes.map((l) => l.id);
}

/**
 * Pose la règle (voir `poserRegle`) puis applique les règles aux opérations `a_classer` de son motif (et de son compte,
 * de son sens et de son montant s'ils y sont). À appeler dans la transaction de l'action de l'utilisateur ; renvoie
 * l'issue de la pose et le nombre d'opérations classées.
 */
export async function poserEtAppliquerRegle(tx: Tx, r: RegleAPoser): Promise<{ regle: IssueRegle; classees: number }> {
  const regle = await poserRegle(tx, r);
  const classees = await appliquerReglesTx(tx, await candidates(tx, r.compteId, r.sens, r.motif, r.montantCentimes ?? null));
  return { regle, classees };
}

/** Verrou de transaction sur un groupe (libellé normalisé + sens) : deux gestes sur le même groupe passent l'un après l'autre. */
const verrouillerGroupe = (tx: Tx, libelleNormalise: string, sens: Sens) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`regle|${sens}|${libelleNormalise}`}, 0))`);

const conditionSens = (sens: Sens): SQL => (sens === "entree" ? gt(operation.montantCentimes, 0) : lt(operation.montantCentimes, 0));

/**
 * Classe d'un geste EXACTEMENT les opérations `a_classer` du groupe affiché (libellé normalisé égal + sens, tous
 * comptes) avec la cible donnée, puis pose la règle générale correspondante (sans condition de compte) pour les
 * prochaines. Le groupe « Sans libellé » (libellé normalisé "") est classé sans règle. Crédit absent de la cible : les
 * opérations et la règle existante gardent le leur. Une seule transaction, verrouillée par groupe : deux classements
 * simultanés du même groupe passent l'un après l'autre et le second ne trouve plus rien à classer. Renvoie le nombre
 * d'opérations classées : 0 si, et seulement si, plus aucune opération du groupe n'était à classer.
 */
export async function classerGroupe(g: { libelleNormalise: string; sens: Sens }, cible: Cible, utilisateurId: string): Promise<number> {
  const { classees, regle } = await db.transaction(async (tx) => {
    await verrouillerGroupe(tx, g.libelleNormalise, g.sens);
    const faites = await tx
      .update(operation)
      .set({
        categorieId: cible.categorieId,
        bienId: cible.bienId,
        ...(cible.creditId === undefined ? {} : { creditId: cible.creditId }),
        etat: "sur",
      })
      .where(and(eq(operation.etat, "a_classer"), eq(operation.libelleNormalise, g.libelleNormalise), conditionSens(g.sens)))
      .returning({ id: operation.id });
    if (faites.length === 0 || g.libelleNormalise === "") return { classees: faites.length, regle: null };
    // Une seule règle, sans condition de compte : le même commerçant sur un autre compte sera classé aussi.
    const r = await poserRegle(tx, { motif: g.libelleNormalise, compteId: null, sens: g.sens, cible, origine: "classement" });
    return { classees: faites.length, regle: r };
  });
  if (classees > 0) {
    await journaliser({
      utilisateurId,
      action: "comptes.classement",
      cible: cible.categorieId,
      details: { operations: classees, reglesCreees: regle === "creee" ? 1 : 0, reglesMisesAJour: regle === "mise_a_jour" ? 1 : 0 },
    });
  }
  return classees;
}

/**
 * Règle à corriger « pour les semblables » d'une opération (revue finale I-2) : la règle qui GAGNE pour elle (celle
 * que l'application des règles choisirait), corrigée avec la cible ; si plusieurs règles du plus fort rang se
 * contredisent, toutes sont corrigées (la contradiction est levée par le choix de l'utilisateur). Aucune ne s'applique :
 * une règle est créée, au montant exact si un crédit est en jeu (deux prêts d'une même banque partagent un libellé),
 * générale sinon. Un crédit choisi (non nul) alors que la règle qui gagne n'est pas au montant exact : une règle au
 * montant exact est posée (elle gagne ensuite pour ce montant), la règle plus large n'est pas touchée (mineur 4).
 */
async function corrigerReglesSemblables(
  tx: Tx,
  op: { compteId: string; montantCentimes: number; libelleNormalise: string },
  sens: Sens,
  cible: Cible,
  creditDeLOperation: string | null,
): Promise<{ regle: IssueRegle | null; classees: number }> {
  const regles = await tx.select().from(regleCategorisation).where(eq(regleCategorisation.motif, op.libelleNormalise));
  const gagnantes = reglesDuPlusFortRang(regles, op);
  const montant = Math.abs(op.montantCentimes);
  const auMontantExact = (c: Cible) => ({ motif: op.libelleNormalise, compteId: null, sens, montantCentimes: montant, cible: c, origine: "correction" as const });

  const creditChoisi = cible.creditId !== undefined && cible.creditId !== null;
  const gagnanteAuMontant = gagnantes.some((r) => r.montantMinCentimes !== null || r.montantMaxCentimes !== null);
  if (gagnantes.length === 0 || (creditChoisi && !gagnanteAuMontant)) {
    const credit = cible.creditId === undefined ? creditDeLOperation : cible.creditId;
    return credit !== null
      ? poserEtAppliquerRegle(tx, auMontantExact({ ...cible, creditId: credit }))
      : poserEtAppliquerRegle(tx, { motif: op.libelleNormalise, compteId: null, sens, cible: { ...cible, creditId: null }, origine: "correction" });
  }

  let regle: IssueRegle = "inchangee";
  let classees = 0;
  for (const g of gagnantes) {
    // La règle qui gagne est corrigée en place (son identité et son origine ne changent pas), puis les règles sont
    // appliquées aux opérations à classer qu'elle peut toucher.
    const corrigee = { categorieId: cible.categorieId, bienId: cible.bienId, creditId: cible.creditId === undefined ? g.creditId : cible.creditId };
    if (cleCible(corrigee) !== cleCible(g) || g.origine === "ia") {
      // Une règle de l'IA corrigée (ou confirmée telle quelle) par un utilisateur devient la sienne.
      const reprise = g.origine === "ia" ? { origine: "correction" as const, confiance: null } : {};
      await tx.update(regleCategorisation).set({ ...corrigee, ...reprise }).where(eq(regleCategorisation.id, g.id));
      regle = "mise_a_jour";
    }
    if (g.origine === "ia" && g.sens !== null) classees += await reprendreOperationsIa(tx, g.motif, g.sens as Sens, cible);
    const exact = g.montantMinCentimes !== null && g.montantMinCentimes === g.montantMaxCentimes ? g.montantMinCentimes : null;
    classees += await appliquerReglesTx(tx, await candidates(tx, g.compteId, g.sens as Sens | null, g.motif, exact));
  }
  return { regle, classees };
}

/**
 * Reclasse une opération à la main, quel que soit son état (elle devient `sur`, `classeeManuellement`). Sans
 * `cible.creditId`, l'opération garde son crédit ; `null` le retire. Avec `pourLesSemblables` (et un libellé non vide),
 * corrige la règle qui gagne pour cette opération, ou en crée une (voir `corrigerReglesSemblables`), et l'applique aux
 * opérations `a_classer` semblables ; les opérations déjà `sur` ne sont pas touchées. Une seule transaction. Renvoie
 * le nombre d'opérations classées (l'opération elle-même comprise), 0 si elle n'existe pas.
 */
export async function reclasserOperation(
  operationId: string,
  cible: Cible,
  pourLesSemblables: boolean,
  utilisateurId: string,
): Promise<number> {
  const resultat = await db.transaction(async (tx) => {
    const [actuelle] = await tx.select({ creditId: operation.creditId }).from(operation).where(eq(operation.id, operationId)).for("update");
    if (!actuelle) return null;
    const [op] = await tx
      .update(operation)
      .set({
        categorieId: cible.categorieId,
        bienId: cible.bienId,
        ...(cible.creditId === undefined ? {} : { creditId: cible.creditId }),
        etat: "sur",
        classeeManuellement: true,
        classeeParIa: false,
      })
      .where(eq(operation.id, operationId))
      .returning({ compteId: operation.compteId, montantCentimes: operation.montantCentimes, libelleNormalise: operation.libelleNormalise });
    if (!op) return null;
    const sens = sensDe(op.montantCentimes);
    if (!pourLesSemblables || !sens || op.libelleNormalise === "") return { semblables: 0, regle: null };
    const r = await corrigerReglesSemblables(tx, op, sens, cible, actuelle.creditId);
    return { semblables: r.classees, regle: r.regle };
  });
  if (!resultat) return 0;
  await journaliser({
    utilisateurId,
    action: "comptes.classement",
    cible: operationId,
    details: { operations: 1 + resultat.semblables, reglesCreees: resultat.regle === "creee" ? 1 : 0, reglesMisesAJour: resultat.regle === "mise_a_jour" ? 1 : 0 },
  });
  return 1 + resultat.semblables;
}
