// Règles de classement des opérations bancaires (spec §9.1, sans IA) : application des règles aux opérations
// `a_classer`, regroupement des opérations à classer par libellé normalisé, classement d'un groupe d'un geste et
// reclassement d'une opération (avec règle « pour les semblables »).
//
// Une règle correspond si le libellé normalisé de l'opération CONTIENT son motif et si chaque condition est vraie :
// compte, sens (entrée si le montant est > 0, sortie s'il est < 0) et fourchette de montant (valeur absolue en
// centimes, bornes incluses). Précision d'une règle = (nombre de conditions non nulles, longueur du motif), comparée
// dans cet ordre ; le motif lui-même n'est pas compté comme condition. La plus précise gagne ; à précision égale avec
// des cibles différentes, l'opération reste `a_classer`. Une opération déjà `sur` n'est jamais modifiée par une règle.
//
// Performance : les règles sont chargées une fois, la correspondance se fait en mémoire et les mises à jour sont
// groupées par cible (une requête par cible et par paquet d'identifiants, jamais une par opération).
// Aucun libellé ni montant n'est écrit dans les logs ni dans le journal d'audit (compteurs et identifiants seulement).
import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { db } from "@/lib/db";
import { operation, regleCategorisation } from "@/lib/db/schema";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Regle = typeof regleCategorisation.$inferSelect;
type Sens = "entree" | "sortie";

/**
 * Ce que l'on attribue à une opération : catégorie, bien et crédit éventuels. Pour `reclasserOperation`, `creditId`
 * absent (undefined) garde le crédit actuel de l'opération et `null` le retire ; ailleurs, absent vaut `null`.
 */
export type Cible = { categorieId: string; bienId: string | null; creditId?: string | null };

export type GroupeAClasser = {
  libelleNormalise: string;
  sens: Sens;
  nombre: number;
  totalCentimes: number;
  premier: Date;
  dernier: Date;
  /** Un libellé d'origine du groupe, pour que l'utilisateur reconnaisse la ligne. */
  exemple: string;
};

/** Taille maximale d'une liste d'identifiants dans une requête (bien en dessous de la limite de paramètres de PostgreSQL). */
const PAQUET = 5_000;

const sensDe = (montantCentimes: number): Sens | null => (montantCentimes > 0 ? "entree" : montantCentimes < 0 ? "sortie" : null);

const cibleDe = (c: Cible) => ({ categorieId: c.categorieId, bienId: c.bienId, creditId: c.creditId ?? null });
const cleCible = (c: { categorieId: string; bienId: string | null; creditId: string | null }) =>
  `${c.categorieId}|${c.bienId ?? ""}|${c.creditId ?? ""}`;

/** Précision d'une règle : [conditions non nulles (compte, sens, fourchette), longueur du motif]. */
function precision(r: Regle): [number, number] {
  const conditions = (r.compteId !== null ? 1 : 0) + (r.sens !== null ? 1 : 0) + (r.montantMinCentimes !== null || r.montantMaxCentimes !== null ? 1 : 0);
  return [conditions, r.motif.length];
}
const compare = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];

type OpALire = { id: string; compteId: string; montantCentimes: number; libelleNormalise: string };

function correspond(r: Regle, o: OpALire): boolean {
  if (r.motif === "" || !o.libelleNormalise.includes(r.motif)) return false;
  if (r.compteId !== null && r.compteId !== o.compteId) return false;
  if (r.sens !== null && r.sens !== sensDe(o.montantCentimes)) return false;
  const absolu = Math.abs(o.montantCentimes);
  if (r.montantMinCentimes !== null && absolu < r.montantMinCentimes) return false;
  if (r.montantMaxCentimes !== null && absolu > r.montantMaxCentimes) return false;
  return true;
}

/** Règle gagnante pour une opération : la plus précise ; `null` si aucune, ou si les plus précises se contredisent. */
function regleGagnante(regles: Regle[], o: OpALire): Regle | null {
  let meilleures: Regle[] = [];
  for (const r of regles) {
    if (!correspond(r, o)) continue;
    const c = meilleures[0] ? compare(precision(r), precision(meilleures[0])) : 1;
    if (c > 0) meilleures = [r];
    else if (c === 0) meilleures.push(r);
  }
  const [premiere, ...autres] = meilleures;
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
  // Règles propres à un compte, et règles valables pour tous les comptes (compteId nul).
  const parCompte = new Map<string, Regle[]>();
  const generales = regles.filter((r) => r.compteId === null);
  for (const r of regles) if (r.compteId !== null) parCompte.set(r.compteId, [...(parCompte.get(r.compteId) ?? []), r]);

  const parCible = new Map<string, { cible: Regle; ids: string[] }>();
  for (const lot of paquets(operationIds)) {
    const ops = await tx
      .select({ id: operation.id, compteId: operation.compteId, montantCentimes: operation.montantCentimes, libelleNormalise: operation.libelleNormalise })
      .from(operation)
      .where(and(inArray(operation.id, lot), eq(operation.etat, "a_classer")));
    for (const o of ops) {
      const gagnante = regleGagnante([...generales, ...(parCompte.get(o.compteId) ?? [])], o);
      if (!gagnante) continue;
      const cle = cleCible(gagnante);
      const entree = parCible.get(cle) ?? { cible: gagnante, ids: [] };
      entree.ids.push(o.id);
      parCible.set(cle, entree);
    }
  }

  let classees = 0;
  for (const { cible, ids } of parCible.values()) {
    for (const lot of paquets(ids)) {
      // `etat = a_classer` rappelé : une opération classée entre-temps n'est jamais écrasée.
      const faites = await tx
        .update(operation)
        .set({ categorieId: cible.categorieId, bienId: cible.bienId, creditId: cible.creditId, etat: "sur" })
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

/** Groupes d'opérations `a_classer` par (libellé normalisé, sens), du plus nombreux au plus petit. Libellés vides exclus. */
export async function groupesAClasser(): Promise<GroupeAClasser[]> {
  const sens = sql<Sens>`case when ${operation.montantCentimes} > 0 then 'entree' else 'sortie' end`;
  const lignes = await db
    .select({
      libelleNormalise: operation.libelleNormalise,
      sens,
      nombre: sql<number>`count(*)::int`,
      totalCentimes: sql<number>`sum(${operation.montantCentimes})::int`,
      premier: sql<Date>`min(${operation.dateOperation})`,
      dernier: sql<Date>`max(${operation.dateOperation})`,
      exemple: sql<string>`min(${operation.libelleOrigine})`,
    })
    .from(operation)
    .where(and(eq(operation.etat, "a_classer"), ne(operation.libelleNormalise, ""), ne(operation.montantCentimes, 0)))
    .groupBy(operation.libelleNormalise, sens)
    .orderBy(desc(sql`count(*)`), operation.libelleNormalise, sens);
  return lignes.map((l) => ({ ...l, premier: new Date(l.premier), dernier: new Date(l.dernier) }));
}

/**
 * Règle à poser : motif, compte (`null` = tous), sens (`null` = les deux), cible, origine et, facultatif,
 * `montantCentimes` : montant exact (valeur absolue, en centimes), enregistré comme une fourchette dont les deux bornes
 * sont égales. Sans montant, la règle n'a pas de fourchette (tous les montants). Une règle avec montant est plus précise
 * qu'une règle sans montant pour le même motif et le même sens (une condition de plus) : elle l'emporte sur les
 * opérations de ce montant, et les deux règles coexistent sans jamais se remplacer.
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
 * Pose la règle « motif + sens + compte éventuel + montant éventuel » (`null` = condition absente, comparé avec
 * `is not distinct from` ; sans montant : fourchette absente, avec montant : bornes égales à ce montant) : crée si elle
 * n'existe pas ; si elle existe avec une autre cible, met cette cible à jour (l'utilisateur vient d'en décider
 * autrement) ; sinon ne fait rien. Une règle sans montant et une règle avec montant ne sont jamais la même règle.
 */
async function poserRegle(tx: Tx, r: RegleAPoser): Promise<"creee" | "mise_a_jour" | "inchangee"> {
  const cible = cibleDe(r.cible);
  const montant = r.montantCentimes ?? null;
  const [existante] = await tx
    .select()
    .from(regleCategorisation)
    .where(
      and(
        eq(regleCategorisation.motif, r.motif),
        sql`${regleCategorisation.compteId} is not distinct from ${r.compteId}::uuid`,
        sql`${regleCategorisation.sens} is not distinct from ${r.sens}::text`,
        montant === null ? isNull(regleCategorisation.montantMinCentimes) : eq(regleCategorisation.montantMinCentimes, montant),
        montant === null ? isNull(regleCategorisation.montantMaxCentimes) : eq(regleCategorisation.montantMaxCentimes, montant),
      ),
    )
    .orderBy(regleCategorisation.creeAt)
    .limit(1);
  if (!existante) {
    await tx
      .insert(regleCategorisation)
      .values({ motif: r.motif, compteId: r.compteId, sens: r.sens, montantMinCentimes: montant, montantMaxCentimes: montant, ...cible, origine: r.origine });
    return "creee";
  }
  if (cleCible(existante) === cleCible(cible)) return "inchangee";
  await tx.update(regleCategorisation).set(cible).where(eq(regleCategorisation.id, existante.id));
  return "mise_a_jour";
}

/** Opérations `a_classer` (du compte, du sens et du montant absolu donnés s'ils le sont) dont le libellé contient le motif. */
async function candidates(tx: Tx, compteId: string | null, sens: Sens | null, motif: string, montant: number | null): Promise<string[]> {
  const lignes = await tx
    .select({ id: operation.id })
    .from(operation)
    .where(
      and(
        eq(operation.etat, "a_classer"),
        compteId === null ? undefined : eq(operation.compteId, compteId),
        sens === null ? undefined : sens === "entree" ? gt(operation.montantCentimes, 0) : lt(operation.montantCentimes, 0),
        sql`strpos(${operation.libelleNormalise}, ${motif}) > 0`,
        montant === null ? undefined : sql`abs(${operation.montantCentimes}) = ${montant}`,
      ),
    );
  return lignes.map((l) => l.id);
}

/**
 * Pose la règle (voir `poserRegle`) puis l'applique aux opérations `a_classer` du compte, du sens et du montant de la
 * règle (s'ils y sont) dont le libellé contient le motif. À appeler dans la transaction de l'action de l'utilisateur ; renvoie l'issue de la
 * pose et le nombre d'opérations classées.
 */
export async function poserEtAppliquerRegle(tx: Tx, r: RegleAPoser): Promise<{ regle: "creee" | "mise_a_jour" | "inchangee"; classees: number }> {
  const regle = await poserRegle(tx, r);
  const classees = await appliquerReglesTx(tx, await candidates(tx, r.compteId, r.sens, r.motif, r.montantCentimes ?? null));
  return { regle, classees };
}

/**
 * Classe d'un geste toutes les opérations `a_classer` d'un groupe (libellé normalisé + sens) et pose la règle
 * correspondante (une seule, sans condition de compte). Une seule transaction.
 * Renvoie le nombre d'opérations classées.
 */
export async function classerGroupe(g: { libelleNormalise: string; sens: Sens }, cible: Cible, utilisateurId: string): Promise<number> {
  if (g.libelleNormalise === "") return 0;
  const { classees, regle } = await db.transaction(async (tx) => {
    const [reste] = await tx
      .select({ id: operation.id })
      .from(operation)
      .where(
        and(
          eq(operation.etat, "a_classer"),
          eq(operation.libelleNormalise, g.libelleNormalise),
          g.sens === "entree" ? gt(operation.montantCentimes, 0) : lt(operation.montantCentimes, 0),
        ),
      )
      .limit(1);
    if (!reste) return { classees: 0, regle: null };
    // Une seule règle, sans condition de compte : le même commerçant sur un autre compte est classé aussi.
    const r = await poserEtAppliquerRegle(tx, { motif: g.libelleNormalise, compteId: null, sens: g.sens, cible, origine: "classement" });
    return { classees: r.classees, regle: r.regle };
  });
  await journaliser({
    utilisateurId,
    action: "comptes.classement",
    cible: cible.categorieId,
    details: { operations: classees, reglesCreees: regle === "creee" ? 1 : 0, reglesMisesAJour: regle === "mise_a_jour" ? 1 : 0 },
  });
  return classees;
}

/**
 * Reclasse une opération à la main, quel que soit son état (elle devient `sur`, `classeeManuellement`). Sans
 * `cible.creditId`, l'opération garde son crédit (et la règle des semblables aussi) ; `null` le retire. Avec
 * `pourLesSemblables`, pose une règle d'origine `correction` et l'applique aux opérations `a_classer` semblables (si
 * une règle au montant exact de l'opération existe pour ce motif et ce sens, c'est elle qui est corrigée, et appliquée
 * aux opérations à classer de ce montant ; la règle sans montant n'est alors pas touchée) ;
 * les opérations déjà `sur` ne sont pas touchées. Une seule transaction. Renvoie le nombre d'opérations classées
 * (l'opération elle-même comprise), 0 si elle n'existe pas.
 */
export async function reclasserOperation(
  operationId: string,
  cible: Cible,
  pourLesSemblables: boolean,
  utilisateurId: string,
): Promise<number> {
  const resultat = await db.transaction(async (tx) => {
    // Crédit absent de la cible : l'opération garde le sien (un formulaire sans champ « Crédit » n'y touche pas),
    // et la règle posée pour les semblables le reprend aussi.
    let cibleEffective = cible;
    if (cible.creditId === undefined) {
      const [actuelle] = await tx.select({ creditId: operation.creditId }).from(operation).where(eq(operation.id, operationId)).for("update");
      if (!actuelle) return null;
      cibleEffective = { ...cible, creditId: actuelle.creditId };
    }
    const [op] = await tx
      .update(operation)
      .set({ ...cibleDe(cibleEffective), etat: "sur", classeeManuellement: true })
      .where(eq(operation.id, operationId))
      .returning({ compteId: operation.compteId, montantCentimes: operation.montantCentimes, libelleNormalise: operation.libelleNormalise });
    if (!op) return null;
    let semblables = 0;
    let regle: "creee" | "mise_a_jour" | "inchangee" | null = null;
    const sens = sensDe(op.montantCentimes);
    if (pourLesSemblables && sens && op.libelleNormalise !== "") {
      // Une règle au montant exact (posée en rattachant des mensualités à un crédit) l'emporte sur la règle sans
      // montant pour ce montant : c'est donc ELLE qu'on corrige, et elle seule ; la règle sans montant reste telle
      // quelle. Son crédit suit la même convention (absent = celui de la règle, null = retiré, sinon celui donné).
      const montant = Math.abs(op.montantCentimes);
      const [auMontant] = await tx
        .select({ creditId: regleCategorisation.creditId })
        .from(regleCategorisation)
        .where(
          and(
            eq(regleCategorisation.motif, op.libelleNormalise),
            isNull(regleCategorisation.compteId),
            eq(regleCategorisation.sens, sens),
            eq(regleCategorisation.montantMinCentimes, montant),
            eq(regleCategorisation.montantMaxCentimes, montant),
          ),
        )
        .orderBy(regleCategorisation.creeAt)
        .limit(1);
      const r = auMontant
        ? await poserEtAppliquerRegle(tx, {
            motif: op.libelleNormalise,
            compteId: null,
            sens,
            montantCentimes: montant,
            cible: { categorieId: cible.categorieId, bienId: cible.bienId, creditId: cible.creditId === undefined ? auMontant.creditId : cible.creditId },
            origine: "correction",
          })
        : await poserEtAppliquerRegle(tx, { motif: op.libelleNormalise, compteId: null, sens, cible: cibleEffective, origine: "correction" });
      regle = r.regle;
      semblables = r.classees;
    }
    return { semblables, regle };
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
