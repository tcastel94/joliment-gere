// Chiffres de l'écran « Comptes » (spec §6) pour un mois de Paris et une vue (foyer, maison, locatif) : entrées,
// sorties, résultat, lignes par catégorie, nombre d'opérations à classer, solde du foyer et comptes dont le mois est
// incomplet. Chaque chiffre vient d'un agrégat SQL (somme en bigint, convertie en nombre) : rien n'est additionné
// en mémoire, et l'IA n'intervient nulle part.
//
// Règles de comptage (spec §6, « Ce qui compte comme entrée ou sortie ») :
// - montant > 0 → entrée, montant < 0 → sortie, montant nul → nulle part ;
// - une opération classée (`sur`) de nature transfert interne ne compte nulle part ;
// - une opération `a_classer` compte toujours (quelle que soit la catégorie proposée), sous la ligne « À classer » ;
// - la mensualité d'un crédit compte en entier ; son découpage capital / intérêts / assurance est une information,
//   donnée seulement sur une ligne de sorties et seulement quand l'échéance du mois fait exactement le total des
//   opérations du crédit, dans la ligne comme dans tout le mois (sinon on ne découpe rien plutôt que de mal découper).
//
// Vues (spec §6, « Vues maison / locatif ») :
// - foyer : toutes les opérations ;
// - maison : bien `residence_principale`, ou sans bien, classée, de nature vie courante, confort ou revenu ;
// - locatif : bien `locatif` (éventuellement un seul bien).
// Une opération à classer sans bien n'appartient qu'au foyer ; avec un bien, elle suit son bien.
//
// Lignes : une par catégorie, plus « À classer » (toutes les opérations `a_classer`) et, en vue foyer seulement,
// « Non réparti » : opérations classées, sans bien, dont la nature (charge, travaux, acquisition) n'a de sens que
// rattachée à un bien. Les natures épargne, régularisation et divers sans bien restent sous leur catégorie.
//
// Aucun montant ni libellé n'est journalisé.
import { sql, type SQL } from "drizzle-orm";
import { comptesNonCouverts } from "@/lib/comptes/couverture";
import { instantDuJour } from "@/lib/comptes/libelle";
import { db } from "@/lib/db";

export type Vue = { type: "foyer" } | { type: "maison" } | { type: "locatif"; bienId?: string };

export type LigneCategorie = {
  /** null pour les lignes « À classer » et « Non réparti ». */
  categorieId: string | null;
  nom: string;
  /** Positif, dans les entrées comme dans les sorties. */
  totalCentimes: number;
  nombre: number;
  /**
   * Lignes de sorties seulement : échéances du mois des crédits portés par les opérations de la ligne, si chacun de ces
   * crédits est validé, a une échéance ce mois-là, et si capital + intérêts + assurance de cette échéance égale à la
   * fois le total des opérations de la ligne rattachées au crédit et le total de toutes ses opérations du mois.
   */
  decoupage?: { capitalCentimes: number; interetsCentimes: number; assuranceCentimes: number };
};

export type ChiffresMois = {
  entreesCentimes: number;
  /** Positif : valeur absolue de la somme des sorties. */
  sortiesCentimes: number;
  resultatCentimes: number;
  entrees: LigneCategorie[];
  sorties: LigneCategorie[];
  /** Opérations à classer du mois dans la vue. */
  aClasser: number;
  /**
   * Opérations à classer de toute la base (tous mois, toutes vues, montant non nul) : le nombre de l'écran
   * « À classer », qui les présente toutes.
   */
  aClasserTotal: number;
  /**
   * Vue foyer seulement (indépendant du mois) : somme des soldes de fin des derniers relevés des comptes ouverts, date
   * la plus ancienne (`du`) et la plus récente (`au`) de ces soldes (égales si tous sont du même jour), et libellés des
   * comptes ouverts sans solde connu (non comptés).
   */
  solde: { centimes: number; du: Date; au: Date; sansReleve: string[] } | null;
  /** Libellés des comptes dont une partie du mois n'est pas couverte (triés). */
  incomplet: string[];
};

export type OperationAffichee = {
  id: string;
  date: Date;
  precisionDate: "jour" | "mois";
  libelle: string;
  montantCentimes: number;
  compte: string;
  categorie: string | null;
  bien: string | null;
  etat: "sur" | "a_classer";
};

export const NOM_A_CLASSER = "À classer";
export const NOM_NON_REPARTI = "Non réparti";

/** Natures qui n'ont de sens que rattachées à un bien : sans bien, l'opération va sous « Non réparti ». */
const NATURES_DE_BIEN = ["charge", "travaux", "acquisition"] as const;
/** Natures d'une opération sans bien qui appartient à la maison. */
const NATURES_MAISON = ["vie_courante", "confort", "revenu"] as const;

const deux = (n: number) => String(n).padStart(2, "0");

/** Bornes du mois de Paris : [1er à 00:00, 1er du mois suivant à 00:00). */
function bornesDuMois(annee: number, mois: number): { debut: Date; fin: Date } {
  if (!Number.isInteger(annee) || annee < 1900 || annee > 9999 || !Number.isInteger(mois) || mois < 1 || mois > 12) {
    throw new Error("Mois invalide.");
  }
  const suivant = mois === 12 ? `${annee + 1}-01-01` : `${annee}-${deux(mois + 1)}-01`;
  return { debut: instantDuJour(`${annee}-${deux(mois)}-01`), fin: instantDuJour(suivant) };
}

const listeSql = (valeurs: readonly string[]): SQL => sql.join(valeurs.map((v) => sql`${v}`), sql`, `);

/** Condition d'appartenance à la vue (alias : o = operation, cat = categorie, b = bien). */
function conditionVue(vue: Vue): SQL {
  switch (vue.type) {
    case "foyer":
      return sql`true`;
    case "maison":
      return sql`(b.type = 'residence_principale'
        or (o.bien_id is null and o.etat = 'sur' and cat.nature in (${listeSql(NATURES_MAISON)})))`;
    case "locatif":
      // Comparaison en texte : un identifiant mal formé ne trouve rien au lieu de faire échouer la requête.
      return vue.bienId === undefined
        ? sql`b.type = 'locatif'`
        : sql`(b.type = 'locatif' and o.bien_id::text = ${vue.bienId})`;
  }
}

/**
 * Opérations comptées de la période `[debut, fin)` dans la vue, avec leur sens et leur « genre » de ligne :
 * `a_classer` (état à classer, ou catégorie absente), `non_reparti` (vue foyer seulement), sinon `categorie`.
 * Partagée avec la comparaison annuelle (`comparaison.ts`) : une seule définition de ce qui compte.
 */
export function operationsComptees(vue: Vue, debut: Date, fin: Date): SQL {
  const genreNonReparti =
    vue.type === "foyer"
      ? sql`when o.bien_id is null and cat.nature in (${listeSql(NATURES_DE_BIEN)}) then 'non_reparti'`
      : sql``;
  return sql`
    select
      o.id, o.date_operation, o.precision_date, o.libelle_origine, o.montant_centimes, o.etat, o.credit_id,
      o.categorie_id, cat.nom as categorie_nom, b.nom as bien_nom, cb.libelle as compte_libelle,
      case when o.montant_centimes > 0 then 'entree' else 'sortie' end as sens,
      case
        when o.etat = 'a_classer' or o.categorie_id is null then 'a_classer'
        ${genreNonReparti}
        else 'categorie'
      end as genre
    from operation o
    join compte_bancaire cb on cb.id = o.compte_id
    left join categorie cat on cat.id = o.categorie_id
    left join bien b on b.id = o.bien_id
    where o.date_operation >= ${debut.toISOString()}::timestamptz
      and o.date_operation < ${fin.toISOString()}::timestamptz
      and o.montant_centimes <> 0
      and (o.etat <> 'sur' or cat.nature is distinct from 'transfert_interne')
      and ${conditionVue(vue)}
  `;
}

type LigneSql = {
  sens: "entree" | "sortie";
  genre: "a_classer" | "non_reparti" | "categorie";
  categorie_id: string | null;
  nom: string;
  total: string;
  nombre: number;
  decoupage_complet: boolean | null;
  capital: string | null;
  interets: string | null;
  assurance: string | null;
};

type TotauxSql = { entrees: string; sorties: string; a_classer: number; a_classer_total: number };

type SoldeSql = { libelle: string; centimes: string | null; au_ms: string | null };

/**
 * Solde du foyer (spec §8.2 et §10) : pour chaque compte ouvert, le solde de fin annoncé par son dernier relevé
 * accepté (comptable, ou à défaut disponible : c'est le relevé qui choisit), additionnés ; les dates rendues sont la
 * plus ancienne et la plus récente de ces soldes. Un compte ouvert sans aucun solde connu n'est pas compté et son libellé est rendu dans `sansReleve`.
 * null si aucun compte ouvert n'a de solde connu.
 */
async function soldeDuFoyer(executant: Pick<typeof db, "execute">): Promise<ChiffresMois["solde"]> {
  const resultat = await executant.execute<SoldeSql>(sql`
    with actifs as (
      select id, libelle from compte_bancaire where clos_at is null or clos_at > now()
    ),
    derniers as (
      select distinct on (i.compte_id)
        i.compte_id, i.solde_fin_centimes, coalesce(i.solde_fin_at, i.fin_at) as au
      from import_fichier i
      where i.compte_id is not null
        and i.controle <> 'echec'
        and i.solde_fin_centimes is not null
      order by i.compte_id, coalesce(i.solde_fin_at, i.fin_at) desc, i.cree_at desc
    )
    select
      a.libelle,
      d.solde_fin_centimes::bigint as centimes,
      (extract(epoch from d.au) * 1000)::bigint as au_ms
    from actifs a
    left join derniers d on d.compte_id = a.id
    order by a.libelle, a.id
  `);
  let centimes = 0;
  let du: number | null = null;
  let au: number | null = null;
  const sansReleve: string[] = [];
  for (const r of resultat.rows) {
    if (r.centimes === null || r.au_ms === null) {
      sansReleve.push(r.libelle);
      continue;
    }
    centimes += Number(r.centimes);
    du = du === null ? Number(r.au_ms) : Math.min(du, Number(r.au_ms));
    au = au === null ? Number(r.au_ms) : Math.max(au, Number(r.au_ms));
  }
  if (du === null || au === null) return null;
  if (!Number.isSafeInteger(centimes)) throw new Error("Solde du foyer hors des entiers sûrs.");
  return { centimes, du: new Date(du), au: new Date(au), sansReleve };
}

export type EcartAccepte = { compte: string; accepteLe: Date; ecartCentimes: number };

/**
 * Comptes OUVERTS dont le dernier relevé passé au contrôle des soldes (`ok` ou `ecart_accepte`, par date d'import) a
 * été importé malgré un écart (spec §8.2 : « l'écart reste enregistré et affiché avec le compte »). Seul un relevé
 * suivant qui PASSE son contrôle (`ok`) efface la ligne ; un relevé non contrôlé (solde disponible ou absent) ou en
 * échec ne change rien.
 * `ecartCentimes` : solde annoncé − solde attendu. Triés par libellé de compte.
 */
export async function ecartsAcceptes(): Promise<EcartAccepte[]> {
  const resultat = await db.execute<{ libelle: string; cree_ms: string; ecart: number }>(sql`
    with derniers as (
      select distinct on (i.compte_id) i.compte_id, i.controle, i.ecart_centimes, i.cree_at
      from import_fichier i
      where i.compte_id is not null and i.controle in ('ok', 'ecart_accepte')
      order by i.compte_id, i.cree_at desc
    )
    select c.libelle, floor(extract(epoch from d.cree_at) * 1000)::bigint as cree_ms, d.ecart_centimes as ecart
    from derniers d
    join compte_bancaire c on c.id = d.compte_id
    where d.controle = 'ecart_accepte' and d.ecart_centimes is not null
      and (c.clos_at is null or c.clos_at > now())
    order by c.libelle, c.id
  `);
  return resultat.rows.map((r) => ({ compte: r.libelle, accepteLe: new Date(Number(r.cree_ms)), ecartCentimes: Number(r.ecart) }));
}

/** Chiffres d'un mois de Paris (`mois` de 1 à 12) dans une vue. */
export async function chiffresDuMois(vue: Vue, annee: number, mois: number): Promise<ChiffresMois> {
  const { debut, fin } = bornesDuMois(annee, mois);
  const ops = operationsComptees(vue, debut, fin);

  // Lecture cohérente : les totaux, les lignes et le solde voient le même état de la base.
  const { totaux, lignes, solde } = await db.transaction(
    async (tx) => {
      const totaux = (
        await tx.execute<TotauxSql>(sql`
          with ops as (${ops})
          select
            coalesce(sum(montant_centimes) filter (where montant_centimes > 0), 0)::bigint as entrees,
            coalesce(-sum(montant_centimes) filter (where montant_centimes < 0), 0)::bigint as sorties,
            (count(*) filter (where etat = 'a_classer'))::int as a_classer,
            (select count(*) from operation where etat = 'a_classer' and montant_centimes <> 0)::int as a_classer_total
          from ops
        `)
      ).rows[0]!;

      // Découpage d'une ligne de catégorie de SORTIES : somme des échéances du mois des crédits distincts qu'elle
      // porte, seulement si chacun de ces crédits est validé, a une échéance ce mois-là, et si cette échéance
      // (capital + intérêts + assurance) égale le total des opérations de la ligne rattachées au crédit ET le total
      // de toutes les opérations du crédit dans le mois (toutes vues et catégories confondues).
      const lignes = (
        await tx.execute<LigneSql>(sql`
          with ops as (${ops}),
          lignes as (
            select
              sens,
              genre,
              case when genre = 'categorie' then categorie_id end as categorie_id,
              case genre
                when 'a_classer' then ${NOM_A_CLASSER}
                when 'non_reparti' then ${NOM_NON_REPARTI}
                else categorie_nom
              end as nom,
              abs(sum(montant_centimes))::bigint as total,
              count(*)::int as nombre
            from ops
            group by 1, 2, 3, 4
          ),
          credits_lignes as (
            select sens, categorie_id, credit_id, -sum(montant_centimes) as total_ligne
            from ops
            where genre = 'categorie' and credit_id is not null and sens = 'sortie'
            group by sens, categorie_id, credit_id
          ),
          decoupages as (
            select
              cl.sens,
              cl.categorie_id,
              bool_and(
                cr.etat = 'valide' and e.nombre > 0
                and e.capital + e.interets + e.assurance = cl.total_ligne
                and e.capital + e.interets + e.assurance = m.total_mois
              ) as complet,
              sum(e.capital)::bigint as capital,
              sum(e.interets)::bigint as interets,
              sum(e.assurance)::bigint as assurance
            from credits_lignes cl
            join credit cr on cr.id = cl.credit_id
            cross join lateral (
              select
                count(*) as nombre,
                sum(ec.capital_centimes) as capital,
                sum(ec.interets_centimes) as interets,
                sum(ec.assurance_centimes) as assurance
              from echeance_credit ec
              where ec.credit_id = cl.credit_id
                and ec.mois >= ${debut.toISOString()}::timestamptz
                and ec.mois < ${fin.toISOString()}::timestamptz
            ) e
            cross join lateral (
              select coalesce(-sum(om.montant_centimes), 0) as total_mois
              from operation om
              where om.credit_id = cl.credit_id
                and om.date_operation >= ${debut.toISOString()}::timestamptz
                and om.date_operation < ${fin.toISOString()}::timestamptz
            ) m
            group by cl.sens, cl.categorie_id
          )
          select
            l.sens, l.genre, l.categorie_id, l.nom, l.total, l.nombre,
            d.complet as decoupage_complet, d.capital, d.interets, d.assurance
          from lignes l
          left join decoupages d
            on l.genre = 'categorie' and d.sens = l.sens and d.categorie_id = l.categorie_id
          order by l.sens, l.total desc, l.nom
        `)
      ).rows;

      const solde = vue.type === "foyer" ? await soldeDuFoyer(tx) : null;
      return { totaux, lignes, solde };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

  const versLigne = (l: LigneSql): LigneCategorie => ({
    categorieId: l.categorie_id,
    nom: l.nom,
    totalCentimes: Number(l.total),
    nombre: l.nombre,
    ...(l.decoupage_complet
      ? {
          decoupage: {
            capitalCentimes: Number(l.capital),
            interetsCentimes: Number(l.interets),
            assuranceCentimes: Number(l.assurance),
          },
        }
      : {}),
  });

  const entreesCentimes = Number(totaux.entrees);
  const sortiesCentimes = Number(totaux.sorties);
  return {
    entreesCentimes,
    sortiesCentimes,
    resultatCentimes: entreesCentimes - sortiesCentimes,
    entrees: lignes.filter((l) => l.sens === "entree").map(versLigne),
    sorties: lignes.filter((l) => l.sens === "sortie").map(versLigne),
    aClasser: totaux.a_classer,
    aClasserTotal: totaux.a_classer_total,
    solde,
    incomplet: await comptesNonCouverts(debut, fin),
  };
}

type OperationSql = {
  id: string;
  date_ms: string;
  precision_date: "jour" | "mois";
  libelle_origine: string;
  montant_centimes: number;
  compte_libelle: string;
  categorie_nom: string | null;
  bien_nom: string | null;
  etat: "sur" | "a_classer";
};

/**
 * Opérations d'une ligne de l'écran, triées par date puis id. `categorieId` désigne une ligne de catégorie ; null
 * désigne la ligne « À classer » ou, avec `ligne = "non_reparti"`, la ligne « Non réparti » (vue foyer).
 */
export async function operationsDe(
  vue: Vue,
  annee: number,
  mois: number,
  sens: "entree" | "sortie",
  categorieId: string | null,
  ligne: "a_classer" | "non_reparti" = "a_classer",
): Promise<OperationAffichee[]> {
  const { debut, fin } = bornesDuMois(annee, mois);
  const choixLigne =
    categorieId === null
      ? sql`genre = ${ligne}`
      : sql`genre = 'categorie' and categorie_id::text = ${categorieId}`;
  const resultat = await db.execute<OperationSql>(sql`
    with ops as (${operationsComptees(vue, debut, fin)})
    select
      id, (extract(epoch from date_operation) * 1000)::bigint as date_ms, precision_date, libelle_origine,
      montant_centimes, compte_libelle, categorie_nom, bien_nom, etat
    from ops
    where sens = ${sens} and ${choixLigne}
    order by date_operation, id
  `);
  return resultat.rows.map((r) => ({
    id: r.id,
    date: new Date(Number(r.date_ms)),
    precisionDate: r.precision_date,
    libelle: r.libelle_origine,
    montantCentimes: r.montant_centimes,
    compte: r.compte_libelle,
    categorie: r.categorie_nom,
    bien: r.bien_nom,
    etat: r.etat,
  }));
}
