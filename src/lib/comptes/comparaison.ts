// Comparaison année par année (spec Bloc 2 §10, « Année par année ») pour une vue (foyer, maison, locatif) : totaux de
// chaque année (entrées, sorties, résultat, écart avec l'année d'avant), lignes par catégorie et résultat mois par mois.
//
// Années : de la première opération connue (toutes vues confondues, pour que les colonnes ne changent pas d'une vue à
// l'autre) à l'année en cours ; sans aucune opération, l'année en cours seule. Bornes d'année et de mois en heure de
// Paris.
//
// Ce qui compte : exactement les règles de l'écran Comptes, par la même requête (`operationsComptees` de totaux.ts),
// lancée une seule fois sur toute la période : la somme des douze mois de `chiffresDuMois` est donc égale aux
// chiffres de l'année. Trois agrégats SQL (par année, par année et mois, par année et ligne) lus dans une même
// transaction ; rien n'est additionné en mémoire. L'IA n'intervient nulle part.
//
// Années incomplètes (spec §7, « Trous ») : une année passée est incomplète si `comptesNonCouverts` (couverture.ts, la
// seule définition de la couverture, classeur compris) signale un compte sur l'année ; `incompletes[année]` donne
// alors les libellés. L'année en cours est toujours incomplète (« en cours ») : elle figure toujours dans
// `incompletes`, avec les comptes non couverts sur ses mois écoulés, du 1er janvier au 1er du mois en cours exclu
// (le jour même n'est presque jamais encore couvert par un relevé) ; liste vide en janvier. Une vérification par
// année, en série. L'écart de résultat est null pour la première année et dès que l'une des deux années comparées est
// incomplète (donc toujours pour l'année en cours).
//
// Lignes par catégorie : regroupées comme sur l'écran Comptes (sens, genre, catégorie), dont « À classer » et, en vue
// foyer, « Non réparti » : une catégorie qui porterait l'un de ces noms reste une ligne à part ; montant positif ; 0 pour une année sans opération. Les entrées d'abord, puis les sorties, chacune triée par
// le montant de la dernière année complète (à défaut, de la dernière année), décroissant, puis par nom.
//
// Aucun montant ni libellé n'est journalisé.
import { TZDate } from "@date-fns/tz";
import { sql } from "drizzle-orm";
import { comptesNonCouverts } from "@/lib/comptes/couverture";
import { instantDuJour } from "@/lib/comptes/libelle";
import { NOM_A_CLASSER, NOM_NON_REPARTI, operationsComptees, type Vue } from "@/lib/comptes/totaux";
import { db } from "@/lib/db";
import { ZONE_PARIS } from "@/lib/dates";

export type ChiffresPeriode = { entreesCentimes: number; sortiesCentimes: number; resultatCentimes: number };

export type Comparaison = {
  annees: number[];
  /** Années incomplètes → libellés des comptes non couverts (liste vide pour l'année en cours). */
  incompletes: Record<number, string[]>;
  /** Montants positifs, une valeur par année de `annees`. */
  parCategorie: { nom: string; sens: "entree" | "sortie"; parAnnee: Record<number, number> }[];
  /** Douze lignes, de janvier (1) à décembre (12). */
  parMois: { mois: number; parAnnee: Record<number, ChiffresPeriode> }[];
  totaux: Record<number, ChiffresPeriode & { ecartResultatCentimes: number | null }>;
};

type SommesSql = { annee: number; entrees: string; sorties: string };
type SommesMoisSql = SommesSql & { mois: number };
type LigneSql = { annee: number; sens: "entree" | "sortie"; genre: string; categorie_id: string | null; nom: string; total: string };

const chiffres = (entrees: number, sorties: number): ChiffresPeriode => ({
  entreesCentimes: entrees,
  sortiesCentimes: sorties,
  resultatCentimes: entrees - sorties,
});

const debutAnnee = (annee: number) => instantDuJour(`${annee}-01-01`);
const deux = (n: number) => String(n).padStart(2, "0");

/**
 * Comparaison des années, de la première opération à l'année en cours, dans une vue. `maintenant` (par défaut l'instant
 * présent) fixe l'année et le mois en cours ; les tests le fixent pour ne pas dépendre de la date du jour.
 */
export async function comparaisonAnnuelle(vue: Vue, maintenant: Date = new Date()): Promise<Comparaison> {
  const ici = new TZDate(maintenant, ZONE_PARIS);
  const courante = ici.getFullYear();
  const moisCourant = ici.getMonth() + 1;

  const { premiere, annuels, mensuels, lignes } = await db.transaction(
    async (tx) => {
      const premiere =
        (
          await tx.execute<{ annee: number | null }>(sql`
            select extract(year from min(date_operation) at time zone ${ZONE_PARIS})::int as annee from operation
          `)
        ).rows[0]?.annee ?? null;
      const debut = debutAnnee(Math.min(premiere ?? courante, courante));
      // Opérations comptées sur toute la période, avec leur année et leur mois de Paris.
      const datees = sql`
        datees as (
          select
            o.*,
            extract(year from o.date_operation at time zone ${ZONE_PARIS})::int as annee,
            extract(month from o.date_operation at time zone ${ZONE_PARIS})::int as mois
          from (${operationsComptees(vue, debut, debutAnnee(courante + 1))}) o
        )
      `;
      const sommes = sql`
        coalesce(sum(montant_centimes) filter (where montant_centimes > 0), 0)::bigint as entrees,
        coalesce(-sum(montant_centimes) filter (where montant_centimes < 0), 0)::bigint as sorties
      `;
      const annuels = (await tx.execute<SommesSql>(sql`with ${datees} select annee, ${sommes} from datees group by annee`)).rows;
      const mensuels = (
        await tx.execute<SommesMoisSql>(sql`with ${datees} select annee, mois, ${sommes} from datees group by annee, mois`)
      ).rows;
      const lignes = (
        await tx.execute<LigneSql>(sql`
          with ${datees}
          select annee, sens, genre, categorie_id, nom, abs(sum(montant_centimes))::bigint as total
          from (
            select annee, sens, genre, montant_centimes,
              case when genre = 'categorie' then categorie_id end as categorie_id,
              case genre
                when 'a_classer' then ${NOM_A_CLASSER}
                when 'non_reparti' then ${NOM_NON_REPARTI}
                else categorie_nom
              end as nom
            from datees
          ) l
          group by annee, sens, genre, categorie_id, nom
        `)
      ).rows;
      return { premiere, annuels, mensuels, lignes };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

  const debut = Math.min(premiere ?? courante, courante);
  const annees = Array.from({ length: courante - debut + 1 }, (_, i) => debut + i);

  // Couverture : un appel par année, en série (une seule connexion à la fois). Année en cours : ses mois écoulés.
  const incompletes: Record<number, string[]> = {};
  for (const a of annees.slice(0, -1)) {
    const libelles = await comptesNonCouverts(debutAnnee(a), debutAnnee(a + 1));
    if (libelles.length > 0) incompletes[a] = libelles;
  }
  incompletes[courante] =
    moisCourant === 1 ? [] : await comptesNonCouverts(debutAnnee(courante), instantDuJour(`${courante}-${deux(moisCourant)}-01`));
  const estIncomplete = (a: number) => a in incompletes;

  const totaux: Comparaison["totaux"] = {};
  for (const a of annees) {
    const s = annuels.find((r) => r.annee === a);
    totaux[a] = { ...chiffres(Number(s?.entrees ?? 0), Number(s?.sorties ?? 0)), ecartResultatCentimes: null };
  }
  for (const a of annees.slice(1)) {
    if (!estIncomplete(a) && !estIncomplete(a - 1)) {
      totaux[a]!.ecartResultatCentimes = totaux[a]!.resultatCentimes - totaux[a - 1]!.resultatCentimes;
    }
  }

  const parMois: Comparaison["parMois"] = Array.from({ length: 12 }, (_, i) => {
    const parAnnee: Record<number, ChiffresPeriode> = {};
    for (const a of annees) {
      const s = mensuels.find((r) => r.annee === a && r.mois === i + 1);
      parAnnee[a] = chiffres(Number(s?.entrees ?? 0), Number(s?.sorties ?? 0));
    }
    return { mois: i + 1, parAnnee };
  });

  // Une ligne par (sens, genre, catégorie), complétée de zéros.
  const parCle = new Map<string, Comparaison["parCategorie"][number]>();
  for (const l of lignes) {
    const cle = `${l.sens}|${l.genre}|${l.categorie_id ?? ""}`;
    let ligne = parCle.get(cle);
    if (!ligne) {
      ligne = { nom: l.nom, sens: l.sens, parAnnee: Object.fromEntries(annees.map((a) => [a, 0])) };
      parCle.set(cle, ligne);
    }
    ligne.parAnnee[l.annee] = Number(l.total);
  }
  const reference = [...annees].reverse().find((a) => !estIncomplete(a)) ?? courante;
  const ordreSens = { entree: 0, sortie: 1 } as const;
  const parCategorie = [...parCle.values()].sort(
    (x, y) =>
      ordreSens[x.sens] - ordreSens[y.sens] ||
      y.parAnnee[reference]! - x.parAnnee[reference]! ||
      x.nom.localeCompare(y.nom, "fr"),
  );

  return { annees, incompletes, parCategorie, parMois, totaux };
}
