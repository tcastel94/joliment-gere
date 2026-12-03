// Service des fiches de crédit (spec Bloc 2 §11) : enregistrement ou modification d'une fiche avec son échéancier
// calculé, validation, rattachement des prélèvements (mensualités) au crédit, et lectures pour les écrans /credits.
//
// - `enregistrerCredit` : une seule transaction ; la fiche passe (ou repasse) à `a_valider` ; l'échéancier est
//   recalculé (`calculerEcheancier`, origine `calcul`) et écrit en upsert sur (crédit, mois), les échéances en trop
//   supprimées. Les mois sont stockés au 1er du mois, minuit heure de Paris, comme les lit `chiffresDuMois`
//   (src/lib/comptes/totaux.ts), qui ne donne un découpage que pour un crédit `valide` ayant une échéance ce mois-là.
// - `lierMensualites` : un groupe de SORTIES de même libellé normalisé reçoit le crédit ; les opérations qui ont déjà
//   une catégorie la gardent, ainsi que leur bien (seul `creditId` est écrit). La règle des prochaines (motif, sens
//   sortie, tous comptes) porte le crédit : une règle existante garde sa catégorie et son bien ; sinon elle prend la
//   catégorie choisie (avec le bien du crédit) ou, à défaut, la catégorie et le bien les plus fréquents du groupe. La
//   règle est posée par `poserEtAppliquerRegle` (src/lib/comptes/regles.ts), qui classe aussi les opérations encore à
//   classer qui lui correspondent.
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
  nombre: number;
  /** Somme signée (négative). */
  totalCentimes: number;
  /** Un libellé d'origine du groupe, pour que l'utilisateur reconnaisse la ligne. */
  exemple: string;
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

/**
 * Rattache au crédit les sorties sans crédit du groupe `libelleNormalise` et pose la règle des prochaines (voir
 * l'en-tête). `categorieId` (facultatif) sert à la règle quand aucune n'existe encore. Renvoie le nombre d'opérations
 * qui ont reçu le crédit. Lève une `ErreurSaisieCredit` (crédit ou catégorie inconnus, groupe vide, aucune catégorie
 * connue pour la règle).
 */
export async function lierMensualites(
  creditId: string,
  g: { libelleNormalise: string; categorieId?: string },
  utilisateurId: string,
): Promise<number> {
  if (!UUID.test(creditId)) throw new ErreurSaisieCredit(MSG_INCONNU);
  if (g.categorieId !== undefined && !UUID.test(g.categorieId)) throw new ErreurSaisieCredit("Cette catégorie n'existe pas.");
  const motif = g.libelleNormalise;
  if (motif === "") throw new ErreurSaisieCredit("Choisissez un groupe de prélèvements.");

  const { operations, regle } = await db.transaction(async (tx) => {
    const [cr] = await tx.select({ bienId: credit.bienId }).from(credit).where(eq(credit.id, creditId));
    if (!cr) throw new ErreurSaisieCredit(MSG_INCONNU);
    if (g.categorieId !== undefined) {
      const [cat] = await tx.select({ id: categorie.id }).from(categorie).where(eq(categorie.id, g.categorieId));
      if (!cat) throw new ErreurSaisieCredit("Cette catégorie n'existe pas.");
    }
    const duGroupe = and(eq(operation.libelleNormalise, motif), lt(operation.montantCentimes, 0), isNull(operation.creditId));
    const groupe = await tx.select({ id: operation.id }).from(operation).where(duGroupe).for("update");
    if (groupe.length === 0) throw new ErreurSaisieCredit("Ce groupe n'a plus de prélèvement à rattacher.");

    // Cible de la règle : règle existante (sa catégorie et son bien), catégorie choisie, ou la plus fréquente du groupe.
    const [existante] = await tx
      .select({ categorieId: regleCategorisation.categorieId, bienId: regleCategorisation.bienId })
      .from(regleCategorisation)
      .where(
        and(
          eq(regleCategorisation.motif, motif),
          isNull(regleCategorisation.compteId),
          eq(regleCategorisation.sens, "sortie"),
          isNull(regleCategorisation.montantMinCentimes),
          isNull(regleCategorisation.montantMaxCentimes),
        ),
      )
      .orderBy(regleCategorisation.creeAt)
      .limit(1);
    let cible: Cible;
    if (existante) {
      cible = { categorieId: existante.categorieId, bienId: existante.bienId, creditId };
    } else if (g.categorieId !== undefined) {
      cible = { categorieId: g.categorieId, bienId: cr.bienId, creditId };
    } else {
      const [frequente] = await tx
        .select({ categorieId: operation.categorieId, bienId: operation.bienId })
        .from(operation)
        .where(and(eq(operation.libelleNormalise, motif), lt(operation.montantCentimes, 0), eq(operation.etat, "sur"), sql`${operation.categorieId} is not null`))
        .groupBy(operation.categorieId, operation.bienId)
        .orderBy(desc(count()), asc(sql`${operation.categorieId}::text`), asc(sql`coalesce(${operation.bienId}::text, '')`))
        .limit(1);
      if (!frequente?.categorieId) throw new ErreurSaisieCredit("Choisissez une catégorie : ces prélèvements ne sont pas encore classés.");
      cible = { categorieId: frequente.categorieId, bienId: frequente.bienId, creditId };
    }

    const avant = await tx.select({ n: count() }).from(operation).where(eq(operation.creditId, creditId));
    // Seul le crédit est écrit : catégorie, bien et état des opérations restent ce qu'ils sont.
    await tx.update(operation).set({ creditId }).where(duGroupe);
    // Règle des prochaines ; elle classe aussi les opérations encore à classer qui lui correspondent.
    const r = await poserEtAppliquerRegle(tx, { motif, compteId: null, sens: "sortie", cible, origine: "classement" });
    const apres = await tx.select({ n: count() }).from(operation).where(eq(operation.creditId, creditId));
    return { operations: apres[0]!.n - avant[0]!.n, regle: r.regle };
  });
  await journaliser({
    utilisateurId,
    action: "credits.rattachement",
    cible: creditId,
    details: { operations, reglesCreees: regle === "creee" ? 1 : 0, reglesMisesAJour: regle === "mise_a_jour" ? 1 : 0 },
  });
  return operations;
}

/**
 * Groupes de sorties sans crédit (à classer ou déjà classées) par libellé normalisé, les plus nombreux d'abord (puis
 * les plus gros montants), 50 au plus : les candidats au rattachement d'un crédit. Libellés vides exclus.
 */
export async function groupesDeSorties(): Promise<GroupeSorties[]> {
  const lignes = await db
    .select({
      libelleNormalise: operation.libelleNormalise,
      nombre: sql<number>`count(*)::int`,
      total: sql<string>`sum(${operation.montantCentimes})::bigint`,
      exemple: sql<string>`min(${operation.libelleOrigine})`,
    })
    .from(operation)
    .where(and(lt(operation.montantCentimes, 0), isNull(operation.creditId), ne(operation.libelleNormalise, "")))
    .groupBy(operation.libelleNormalise)
    .orderBy(desc(sql`count(*)`), asc(sql`sum(${operation.montantCentimes})`), asc(operation.libelleNormalise))
    .limit(GROUPES_MAX);
  return lignes.map((l) => ({ libelleNormalise: l.libelleNormalise, nombre: l.nombre, totalCentimes: Number(l.total), exemple: l.exemple }));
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
