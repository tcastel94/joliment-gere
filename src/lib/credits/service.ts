// Service des fiches de crédit (spec Bloc 2 §11) : enregistrement ou modification d'une fiche avec son échéancier
// calculé, validation, rattachement des prélèvements (mensualités) au crédit, et lectures pour les écrans /credits.
//
// - `enregistrerCredit` : une seule transaction ; la fiche passe (ou repasse) à `a_valider` ; l'échéancier est
//   recalculé (`calculerEcheancier`, origine `calcul`) et écrit en upsert sur (crédit, mois), les échéances en trop
//   supprimées. Les mois sont stockés au 1er du mois, minuit heure de Paris, comme les lit `chiffresDuMois`
//   (src/lib/comptes/totaux.ts), qui ne donne un découpage que pour un crédit `valide` ayant une échéance ce mois-là.
// - `lierMensualites` / `rattacherMensualites` : un groupe de SORTIES de même libellé normalisé ET de même montant
//   reçoit le crédit (les chiffres étant retirés des libellés normalisés, c'est le montant qui sépare deux prêts d'une
//   même banque) ; les opérations qui ont déjà une catégorie la gardent, ainsi que leur bien (seul `creditId` est
//   écrit). La règle des prochaines (motif, sens sortie, tous comptes, CE montant exact) porte le crédit : elle
//   l'emporte sur une règle du même motif sans montant, qui reste telle quelle. Une règle de ce montant qui existe déjà
//   garde sa catégorie et son bien. Sinon, la catégorie vient de la règle du motif sans montant, à défaut de la
//   catégorie choisie, à défaut du couple (catégorie, bien) le plus fréquent du groupe ; le bien est celui du crédit
//   s'il en a un, sinon celui de cette source. La règle est posée par
//   `poserEtAppliquerRegle` (src/lib/comptes/regles.ts), qui classe aussi les opérations encore à classer qui lui
//   correspondent. Un prélèvement dont le montant change n'est plus rattaché tout seul : il se rattache à nouveau.
// Journal d'audit : identifiants et compteurs seulement, jamais un montant, un libellé ni un nom de banque.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { and, asc, count, desc, eq, isNull, lt, ne, notInArray, sql } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { instantDuJour, jourDeParis } from "@/lib/comptes/libelle";
import { poserEtAppliquerRegle, type Cible } from "@/lib/comptes/regles";
import { db } from "@/lib/db";
import { bien, categorie, credit, echeanceCredit, operation, regleCategorisation } from "@/lib/db/schema";
import { ZONE_PARIS } from "@/lib/dates";
import { calculerEcheancier, ErreurSaisieCredit, restantDuAuMois, type Echeance, type FicheCredit } from "./echeancier";
import { LONGUEUR_MAX_BANQUE, LONGUEUR_MAX_LIBELLE_CREDIT, type SaisieCredit } from "./saisie";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Nombre maximal de groupes proposés au rattachement. */
export const GROUPES_MAX = 50;

const MSG_INCONNU = "Ce crédit n'existe pas.";

/** Mois de Paris "AAAA-MM" d'un instant. */
const moisDeParis = (instant: Date): string => format(new TZDate(instant, ZONE_PARIS), "yyyy-MM");
/** "AAAA-MM" → 1er du mois, minuit heure de Paris. */
const instantDuMois = (mois: string): Date => instantDuJour(`${mois}-01`);

export type FicheLue = FicheCredit & {
  id: string;
  libelle: string;
  banque: string;
  bienId: string | null;
  /** Nom du bien, null s'il n'y en a pas. */
  bien: string | null;
  repere: { centimes: number; jour: string } | null;
  etat: "a_valider" | "valide";
};

export type CreditLu = { fiche: FicheLue; echeances: Echeance[]; operationsRattachees: number };

export type CreditListe = {
  id: string;
  libelle: string;
  banque: string;
  bien: string | null;
  etat: "a_valider" | "valide";
  /** Capital restant dû du mois demandé (voir `restantDuAuMois`). */
  restantDuCentimes: number;
};

export type GroupeSorties = {
  libelleNormalise: string;
  /** Montant de chaque prélèvement du groupe, en valeur absolue. */
  montantCentimes: number;
  nombre: number;
  /** Un libellé d'origine du groupe, pour que l'utilisateur reconnaisse la ligne. */
  exemple: string;
  /** Dates du premier et du dernier prélèvement. */
  premier: Date;
  dernier: Date;
};

/**
 * Enregistre une fiche (nouvelle, ou existante si `saisie.id`) et son échéancier recalculé ; la fiche est `a_valider`.
 * Lève une `ErreurSaisieCredit` si la fiche est incohérente ou si le crédit à modifier n'existe pas. Renvoie l'id.
 */
export async function enregistrerCredit(saisie: SaisieCredit, utilisateurId: string): Promise<string> {
  const echeancier = calculerEcheancier(saisie);
  if (saisie.libelle.trim().length < 1 || saisie.libelle.length > LONGUEUR_MAX_LIBELLE_CREDIT) throw new ErreurSaisieCredit("Le nom du crédit fait de 1 à 80 caractères.");
  if (saisie.banque.length > LONGUEUR_MAX_BANQUE) throw new ErreurSaisieCredit("Le nom de la banque fait au plus 60 caractères.");
  if (saisie.id !== undefined && !UUID.test(saisie.id)) throw new ErreurSaisieCredit(MSG_INCONNU);
  const valeurs = {
    libelle: saisie.libelle,
    banque: saisie.banque,
    bienId: saisie.bienId,
    capitalCentimes: saisie.capitalCentimes,
    tauxPcm: saisie.tauxPcm,
    dureeMois: saisie.dureeMois,
    debutAt: instantDuMois(saisie.debut),
    differeMois: saisie.differeMois,
    differeType: saisie.differeType,
    mensualiteCentimes: saisie.mensualiteCentimes,
    assuranceCentimes: saisie.assuranceCentimes,
    repereCrdCentimes: saisie.repere?.centimes ?? null,
    repereAt: saisie.repere ? instantDuJour(saisie.repere.jour) : null,
    etat: "a_valider" as const,
  };
  const mois = echeancier.map((e) => instantDuMois(e.mois));

  const id = await db.transaction(async (tx) => {
    if (saisie.bienId !== null) {
      const [b] = UUID.test(saisie.bienId) ? await tx.select({ id: bien.id }).from(bien).where(eq(bien.id, saisie.bienId)) : [];
      if (!b) throw new ErreurSaisieCredit("Ce bien n'existe plus.");
    }
    let id: string;
    if (saisie.id !== undefined) {
      const [maj] = await tx.update(credit).set(valeurs).where(eq(credit.id, saisie.id)).returning({ id: credit.id });
      if (!maj) throw new ErreurSaisieCredit(MSG_INCONNU);
      id = maj.id;
    } else {
      const [cree] = await tx.insert(credit).values(valeurs).returning({ id: credit.id });
      id = cree!.id;
    }
    await tx
      .insert(echeanceCredit)
      .values(
        echeancier.map((e, i) => ({
          creditId: id,
          mois: mois[i]!,
          capitalCentimes: e.capitalCentimes,
          interetsCentimes: e.interetsCentimes,
          assuranceCentimes: e.assuranceCentimes,
          restantDuCentimes: e.restantDuCentimes,
          origine: "calcul" as const,
        })),
      )
      .onConflictDoUpdate({
        target: [echeanceCredit.creditId, echeanceCredit.mois],
        set: {
          capitalCentimes: sql`excluded.capital_centimes`,
          interetsCentimes: sql`excluded.interets_centimes`,
          assuranceCentimes: sql`excluded.assurance_centimes`,
          restantDuCentimes: sql`excluded.restant_du_centimes`,
          origine: sql`excluded.origine`,
        },
      });
    // Échéances d'un ancien calcul qui ne sont plus dans le nouveau (durée raccourcie, début déplacé…).
    await tx.delete(echeanceCredit).where(and(eq(echeanceCredit.creditId, id), notInArray(echeanceCredit.mois, mois)));
    return id;
  });
  await journaliser({
    utilisateurId,
    action: "credits.enregistrement",
    cible: id,
    details: { echeances: echeancier.length, modification: saisie.id !== undefined },
  });
  return id;
}

/** Valide une fiche : son échéancier entre alors dans le découpage de l'écran Comptes. Crédit inconnu : `ErreurSaisieCredit`. */
export async function validerCredit(creditId: string, utilisateurId: string): Promise<void> {
  if (!UUID.test(creditId)) throw new ErreurSaisieCredit(MSG_INCONNU);
  const [fait] = await db.update(credit).set({ etat: "valide" }).where(eq(credit.id, creditId)).returning({ id: credit.id });
  if (!fait) throw new ErreurSaisieCredit(MSG_INCONNU);
  await journaliser({ utilisateurId, action: "credits.validation", cible: creditId });
}

/** Issue d'un rattachement : opérations qui ont reçu le crédit, règle posée, catégorie choisie mais non retenue. */
export type IssueRattachement = {
  operations: number;
  regle: "creee" | "mise_a_jour" | "inchangee";
  /** Une catégorie était choisie, mais une règle existante décidait déjà de la catégorie : elle est gardée. */
  categorieGardee: boolean;
};

/**
 * Rattache au crédit les sorties sans crédit du groupe (libellé normalisé, montant absolu) et pose la règle des
 * prochaines, avec ce montant (voir l'en-tête). `categorieId` (facultatif) sert à la règle quand aucune règle ne décide
 * encore de la catégorie. Lève une `ErreurSaisieCredit` (crédit ou catégorie inconnus, groupe vide, aucune catégorie
 * connue pour la règle).
 */
export async function rattacherMensualites(
  creditId: string,
  g: { libelleNormalise: string; montantCentimes: number; categorieId?: string },
  utilisateurId: string,
): Promise<IssueRattachement> {
  if (!UUID.test(creditId)) throw new ErreurSaisieCredit(MSG_INCONNU);
  if (g.categorieId !== undefined && !UUID.test(g.categorieId)) throw new ErreurSaisieCredit("Cette catégorie n'existe plus.");
  const motif = g.libelleNormalise;
  const montant = g.montantCentimes;
  if (motif === "" || !Number.isSafeInteger(montant) || montant <= 0) throw new ErreurSaisieCredit("Choisissez un groupe de prélèvements.");

  const issue = await db.transaction(async (tx): Promise<IssueRattachement> => {
    const [cr] = await tx.select({ bienId: credit.bienId }).from(credit).where(eq(credit.id, creditId));
    if (!cr) throw new ErreurSaisieCredit(MSG_INCONNU);
    if (g.categorieId !== undefined) {
      const [cat] = await tx.select({ id: categorie.id }).from(categorie).where(eq(categorie.id, g.categorieId));
      if (!cat) throw new ErreurSaisieCredit("Cette catégorie n'existe plus.");
    }
    const duGroupe = and(
      eq(operation.libelleNormalise, motif),
      eq(operation.montantCentimes, -montant),
      isNull(operation.creditId),
    );
    const groupe = await tx.select({ id: operation.id }).from(operation).where(duGroupe).for("update");
    if (groupe.length === 0) throw new ErreurSaisieCredit("Ce groupe n'a plus de prélèvement à rattacher.");

    // Règle qui décide déjà de la catégorie : celle de ce montant, sinon celle du motif sans montant.
    const regleDuMotif = (avecMontant: boolean) =>
      tx
        .select({ categorieId: regleCategorisation.categorieId, bienId: regleCategorisation.bienId })
        .from(regleCategorisation)
        .where(
          and(
            eq(regleCategorisation.motif, motif),
            isNull(regleCategorisation.compteId),
            eq(regleCategorisation.sens, "sortie"),
            avecMontant ? eq(regleCategorisation.montantMinCentimes, montant) : isNull(regleCategorisation.montantMinCentimes),
            avecMontant ? eq(regleCategorisation.montantMaxCentimes, montant) : isNull(regleCategorisation.montantMaxCentimes),
          ),
        )
        .orderBy(regleCategorisation.creeAt)
        .limit(1);
    const [deCeMontant] = await regleDuMotif(true);
    const existante = deCeMontant ?? (await regleDuMotif(false))[0];

    // Bien d'une règle NOUVELLE : celui du crédit s'il en a un (la mensualité d'un prêt va à son bien), sinon celui de
    // la source de la catégorie. Une règle de ce montant qui existe déjà garde le sien.
    let cible: Cible;
    if (deCeMontant) {
      cible = { categorieId: deCeMontant.categorieId, bienId: deCeMontant.bienId, creditId };
    } else if (existante) {
      cible = { categorieId: existante.categorieId, bienId: cr.bienId ?? existante.bienId, creditId };
    } else if (g.categorieId !== undefined) {
      cible = { categorieId: g.categorieId, bienId: cr.bienId, creditId };
    } else {
      // Couple (catégorie, bien) le plus fréquent des opérations classées du groupe ; à égalité, le plus récemment
      // utilisé, puis le nom de la catégorie et celui du bien (ordre stable, indépendant des identifiants).
      const [frequente] = await tx
        .select({ categorieId: operation.categorieId, bienId: operation.bienId })
        .from(operation)
        .innerJoin(categorie, eq(categorie.id, operation.categorieId))
        .leftJoin(bien, eq(bien.id, operation.bienId))
        .where(and(eq(operation.libelleNormalise, motif), eq(operation.montantCentimes, -montant), eq(operation.etat, "sur")))
        .groupBy(operation.categorieId, operation.bienId, categorie.nom, bien.nom)
        .orderBy(desc(count()), desc(sql`max(${operation.dateOperation})`), asc(categorie.nom), sql`${bien.nom} asc nulls first`)
        .limit(1);
      if (!frequente?.categorieId) throw new ErreurSaisieCredit("Choisissez une catégorie : ces prélèvements ne sont pas encore classés.");
      cible = { categorieId: frequente.categorieId, bienId: cr.bienId ?? frequente.bienId, creditId };
    }

    const avant = await tx.select({ n: count() }).from(operation).where(eq(operation.creditId, creditId));
    // Seul le crédit est écrit : catégorie, bien et état des opérations restent ce qu'ils sont.
    await tx.update(operation).set({ creditId }).where(duGroupe);
    // Règle des prochaines, pour ce montant seulement ; elle classe aussi les opérations encore à classer qui lui
    // correspondent.
    const r = await poserEtAppliquerRegle(tx, { motif, compteId: null, sens: "sortie", montantCentimes: montant, cible, origine: "classement" });
    const apres = await tx.select({ n: count() }).from(operation).where(eq(operation.creditId, creditId));
    return { operations: apres[0]!.n - avant[0]!.n, regle: r.regle, categorieGardee: existante !== undefined && g.categorieId !== undefined };
  });
  await journaliser({
    utilisateurId,
    action: "credits.rattachement",
    cible: creditId,
    details: { operations: issue.operations, reglesCreees: issue.regle === "creee" ? 1 : 0, reglesMisesAJour: issue.regle === "mise_a_jour" ? 1 : 0 },
  });
  return issue;
}

/** Comme `rattacherMensualites`, en ne renvoyant que le nombre d'opérations qui ont reçu le crédit. */
export async function lierMensualites(
  creditId: string,
  g: { libelleNormalise: string; montantCentimes: number; categorieId?: string },
  utilisateurId: string,
): Promise<number> {
  return (await rattacherMensualites(creditId, g, utilisateurId)).operations;
}

/**
 * Groupes de sorties sans crédit (à classer ou déjà classées) par (libellé normalisé, montant) : deux prêts d'une même
 * banque, dont les libellés ne diffèrent que par des chiffres, ont des montants différents et forment deux groupes. Les
 * plus nombreux d'abord (puis les plus gros montants), 50 au plus. Libellés vides exclus.
 */
export async function groupesDeSorties(): Promise<GroupeSorties[]> {
  const lignes = await db
    .select({
      libelleNormalise: operation.libelleNormalise,
      montant: sql<number>`(-${operation.montantCentimes})::int`,
      nombre: sql<number>`count(*)::int`,
      exemple: sql<string>`min(${operation.libelleOrigine})`,
      premier: sql<Date>`min(${operation.dateOperation})`,
      dernier: sql<Date>`max(${operation.dateOperation})`,
    })
    .from(operation)
    .where(and(lt(operation.montantCentimes, 0), isNull(operation.creditId), ne(operation.libelleNormalise, "")))
    .groupBy(operation.libelleNormalise, operation.montantCentimes)
    .orderBy(desc(sql`count(*)`), asc(operation.montantCentimes), asc(operation.libelleNormalise))
    .limit(GROUPES_MAX);
  return lignes.map((l) => ({
    libelleNormalise: l.libelleNormalise,
    montantCentimes: Number(l.montant),
    nombre: l.nombre,
    exemple: l.exemple,
    premier: new Date(l.premier),
    dernier: new Date(l.dernier),
  }));
}

/** Une fiche, son échéancier et le nombre d'opérations rattachées ; null si le crédit n'existe pas. */
export async function lireCredit(id: string): Promise<CreditLu | null> {
  if (!UUID.test(id)) return null;
  const [c] = await db
    .select({ credit, bien: bien.nom })
    .from(credit)
    .leftJoin(bien, eq(bien.id, credit.bienId))
    .where(eq(credit.id, id));
  if (!c) return null;
  const [lignes, rattachees] = await Promise.all([
    db.select().from(echeanceCredit).where(eq(echeanceCredit.creditId, id)).orderBy(asc(echeanceCredit.mois)),
    db.select({ n: count() }).from(operation).where(eq(operation.creditId, id)),
  ]);
  const f = c.credit;
  return {
    fiche: {
      id: f.id,
      libelle: f.libelle,
      banque: f.banque,
      bienId: f.bienId,
      bien: c.bien,
      capitalCentimes: f.capitalCentimes,
      tauxPcm: f.tauxPcm,
      dureeMois: f.dureeMois,
      debut: moisDeParis(f.debutAt),
      differeMois: f.differeMois,
      differeType: f.differeType,
      mensualiteCentimes: f.mensualiteCentimes,
      assuranceCentimes: f.assuranceCentimes,
      repere: f.repereCrdCentimes !== null && f.repereAt !== null ? { centimes: f.repereCrdCentimes, jour: jourDeParis(f.repereAt) } : null,
      etat: f.etat,
    },
    echeances: lignes.map((l) => ({
      mois: moisDeParis(l.mois),
      capitalCentimes: l.capitalCentimes,
      interetsCentimes: l.interetsCentimes,
      assuranceCentimes: l.assuranceCentimes,
      restantDuCentimes: l.restantDuCentimes,
    })),
    operationsRattachees: rattachees[0]!.n,
  };
}

/** Toutes les fiches, par nom, avec leur capital restant dû au mois de Paris `mois` ("AAAA-MM"). */
export async function listeCredits(mois: string): Promise<CreditListe[]> {
  const [fiches, lignes] = await Promise.all([
    db
      .select({ id: credit.id, libelle: credit.libelle, banque: credit.banque, etat: credit.etat, capitalCentimes: credit.capitalCentimes, bien: bien.nom })
      .from(credit)
      .leftJoin(bien, eq(bien.id, credit.bienId))
      .orderBy(asc(credit.libelle), asc(credit.creeAt)),
    db
      .select({ creditId: echeanceCredit.creditId, mois: echeanceCredit.mois, restantDuCentimes: echeanceCredit.restantDuCentimes })
      .from(echeanceCredit)
      .orderBy(asc(echeanceCredit.mois)),
  ]);
  const parCredit = new Map<string, Echeance[]>();
  for (const l of lignes) {
    const e: Echeance = { mois: moisDeParis(l.mois), capitalCentimes: 0, interetsCentimes: 0, assuranceCentimes: 0, restantDuCentimes: l.restantDuCentimes };
    const liste = parCredit.get(l.creditId);
    if (liste) liste.push(e);
    else parCredit.set(l.creditId, [e]);
  }
  return fiches.map((f) => ({
    id: f.id,
    libelle: f.libelle,
    banque: f.banque,
    bien: f.bien,
    etat: f.etat,
    restantDuCentimes: restantDuAuMois(parCredit.get(f.id) ?? [], mois, f.capitalCentimes),
  }));
}
