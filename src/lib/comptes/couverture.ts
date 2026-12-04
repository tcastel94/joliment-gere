// Couverture des comptes bancaires (spec §7, « Trous ») : sur quels jours la base connaît-elle toutes les opérations
// d'un compte ? Un compte est couvert, jour par jour (jours de Paris, bornes incluses) :
//   (a) par le classeur, du 1er jour du mois de sa première opération de source `classeur` au 31/12/2023 ;
//   (b) par chaque import réussi qui lui est rattaché (`controle` ≠ `echec`), du jour de `debutAt` au jour de `finAt`.
// Les intervalles se chevauchent ou se suivent librement : un jour est couvert dès qu'un intervalle le contient, ce
// qui revient à fusionner les intervalles contigus (jour N puis jour N+1) ou chevauchants.
// Un compte est « non couvert » sur une période si un jour de la période, ramenée à
// [suiviDepuis, clôture ou maintenant], échappe à toute couverture. Période ramenée vide → compte jamais signalé.
// Tout le calcul est fait en SQL. Rien n'est journalisé.
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { ZONE_PARIS } from "@/lib/dates";

/** Dernier jour couvert par le classeur (la bascule vers les fichiers bancaires est au 1er janvier 2024). */
const FIN_CLASSEUR = "2023-12-31";

/**
 * Libellés (triés) des comptes suivis dont une partie de la période `[debut, fin)` n'est couverte ni par le
 * classeur ni par un import réussi. `fin` est exclue (ex. : `debut` = 1er mars 00:00 Paris, `fin` = 1er avril 00:00
 * Paris pour le mois de mars). La clôture (`closAt`) est exclue de la même façon ; « maintenant » est inclus : le jour
 * en cours doit être couvert pour que la période soit complète.
 */
export async function comptesNonCouverts(debut: Date, fin: Date): Promise<string[]> {
  if (!(debut < fin)) return [];
  // Un instant exclu `t` a pour dernier jour inclus le jour de Paris de `t - 1 µs`.
  const resultat = await db.execute<{ libelle: string }>(sql`
    with periodes as (
      select
        c.id,
        c.libelle,
        greatest(
          (${debut.toISOString()}::timestamptz at time zone ${ZONE_PARIS})::date,
          (c.suivi_depuis at time zone ${ZONE_PARIS})::date
        ) as premier_jour,
        least(
          ((${fin.toISOString()}::timestamptz - interval '1 microsecond') at time zone ${ZONE_PARIS})::date,
          coalesce(((c.clos_at - interval '1 microsecond') at time zone ${ZONE_PARIS})::date, 'infinity'::date),
          (now() at time zone ${ZONE_PARIS})::date
        ) as dernier_jour
      from compte_bancaire c
    ),
    couvertures as (
      select i.compte_id, (i.debut_at at time zone ${ZONE_PARIS})::date as du, (i.fin_at at time zone ${ZONE_PARIS})::date as au
      from import_fichier i
      where i.compte_id is not null and i.controle <> 'echec'
      union all
      select o.compte_id,
             date_trunc('month', min(o.date_operation at time zone ${ZONE_PARIS}))::date as du,
             ${FIN_CLASSEUR}::date as au
      from operation o
      where o.source = 'classeur'
      group by o.compte_id
    )
    select p.libelle
    from periodes p
    where p.premier_jour <= p.dernier_jour
      and exists (
        select 1
        from generate_series(p.premier_jour, p.dernier_jour, interval '1 day') as g(jour)
        where not exists (
          select 1 from couvertures v
          where v.compte_id = p.id and g.jour::date between v.du and v.au
        )
      )
    order by p.libelle, p.id
  `);
  return resultat.rows.map((r) => r.libelle);
}
