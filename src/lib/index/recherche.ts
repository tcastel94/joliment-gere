// Recherche hybride pour l'assistant documentaire : combine le sens (similarité cosinus pgvector) et les mots exacts
// (recherche plein texte française) sur les fragments indexés, puis fusionne les deux classements par rangs
// réciproques (RRF, k = 60). Ne renvoie jamais les fragments d'un document remplacé ni d'un mail non « foyer ».
// Ollama indisponible (pas de vecteur pour la question) : repli sur les seuls mots exacts, signalé à l'appelant.
// La question n'est jamais journalisée ni concaténée dans le SQL : elle passe uniquement en paramètre lié.
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { ErreurIaIndisponible, type ClientIa } from "@/lib/ia/ollama";

/** Similarité cosinus minimale pour qu'un fragment soit jugé pertinent par le sens seul. */
export const SEUIL_PERTINENCE = 0.45;
const CANDIDATS_PAR_METHODE = 40;
const CONSTANTE_RRF = 60;
const LIMITE_MAX = 50;

export type SourceFragment =
  | { type: "mail"; id: string; objet: string; expediteur: string; date: Date | null }
  | { type: "document"; id: string; titre: string; date: Date | null };

export type FragmentTrouve = {
  fragmentId: string;
  source: SourceFragment;
  texte: string;
  similarite: number;
  motsCles: boolean;
  pertinent: boolean;
};

type Ligne = {
  id: string;
  source_type: "mail" | "document";
  texte: string;
  date_source: Date | string | null;
  similarite: number | string;
  mots_cles: boolean;
  mail_id: string | null;
  objet: string | null;
  expediteur: string | null;
  document_id: string | null;
  titre: string | null;
};

const enDate = (d: Date | string | null) => (d === null ? null : new Date(d));

/** Fragments éligibles : documents non remplacés, mails « foyer » uniquement. */
const ELIGIBLES = sql`
  eligibles AS (
    SELECT f.*, m.objet, m.expediteur, d.titre
    FROM fragment f
    LEFT JOIN mail m ON m.id = f.mail_id
    LEFT JOIN document d ON d.id = f.document_id
    WHERE (f.source_type = 'mail' AND m.statut = 'foyer')
       OR (f.source_type = 'document' AND d.remplace_par IS NULL)
  )`;

/**
 * Requête plein texte française. `tous` (recherche normale) : chaque mot de la question doit figurer dans le fragment
 * (`websearch_to_tsquery`, mots reliés par ET) — c'est le signal « mots-clés » précis qui complète le sens.
 * `au_moins_un` (repli quand Ollama est arrêté, sans vecteur) : les mots sont reliés par OU, sinon une question en
 * langage courant (« quel est le montant de la facture EDF de mars ») ne trouverait presque jamais de fragment qui
 * contienne tous ses mots ; le classement `ts_rank_cd` place en tête les fragments qui en partagent le plus.
 */
type ModeMots = "tous" | "au_moins_un";
const requeteMots = (texte: string, mode: ModeMots) =>
  mode === "tous"
    ? sql`websearch_to_tsquery('french', ${texte})`
    : sql`(SELECT replace(plainto_tsquery('french', ${texte})::text, ' & ', ' | ')::tsquery)`;

/** Classement par les mots (recherche plein texte française). */
const parMots = (texte: string, mode: ModeMots = "tous") => sql`
  par_mots AS (
    SELECT e.id, row_number() OVER (ORDER BY ts_rank_cd(e.recherche, q.q) DESC, e.id) AS rang
    FROM eligibles e, ${requeteMots(texte, mode)} AS q(q)
    WHERE e.recherche @@ q.q
    ORDER BY ts_rank_cd(e.recherche, q.q) DESC, e.id
    LIMIT ${CANDIDATS_PAR_METHODE}
  )`;

export type ResultatRecherche = {
  fragments: FragmentTrouve[];
  /** Vrai quand Ollama n'a pas pu fournir le vecteur de la question : seuls les mots exacts ont servi. */
  parMotsSeulement: boolean;
};

/** Recherche hybride ; voir `rechercherDetaille` pour le repli quand Ollama est arrêté. */
export async function rechercher(question: string, o: { limite: number; ia: ClientIa }): Promise<FragmentTrouve[]> {
  return (await rechercherDetaille(question, o)).fragments;
}

/**
 * Recherche hybride. Si Ollama est indisponible (`ErreurIaIndisponible` sur le vecteur de la question : NAS éteint,
 * modèle absent…), repli sur la seule recherche plein texte : chaque fragment trouvé l'est par ses mots
 * (`pertinent` = `motsCles` = vrai, similarité 0) et `parMotsSeulement` est vrai. Dans ce repli, un fragment est retenu
 * dès qu'il partage un mot de la question (voir `requeteMots`). Les autres erreurs remontent.
 */
export async function rechercherDetaille(question: string, o: { limite: number; ia: ClientIa }): Promise<ResultatRecherche> {
  const texte = question.trim();
  if (texte === "") return { fragments: [], parMotsSeulement: false };
  const limite = Math.min(Math.max(Math.floor(o.limite), 0), LIMITE_MAX);
  if (!Number.isFinite(limite) || limite === 0) return { fragments: [], parMotsSeulement: false };

  let vecteur: number[] | undefined;
  try {
    [vecteur] = await o.ia.incorporer([texte]);
  } catch (e) {
    if (!(e instanceof ErreurIaIndisponible)) throw e;
    const resultat = await db.execute<Ligne>(sql`
      WITH ${ELIGIBLES}, ${parMots(texte, "au_moins_un")}
      SELECT e.id, e.source_type, e.texte, e.date_source, e.mail_id, e.document_id, e.objet, e.expediteur, e.titre,
             0 AS similarite, true AS mots_cles
      FROM par_mots w JOIN eligibles e ON e.id = w.id
      ORDER BY w.rang
      LIMIT ${limite}
    `);
    return { fragments: resultat.rows.map(versFragment), parMotsSeulement: true };
  }
  if (!vecteur) return { fragments: [], parMotsSeulement: false };
  const litteral = `[${vecteur.join(",")}]`;

  const resultat = await db.execute<Ligne>(sql`
    WITH ${ELIGIBLES},
    par_sens AS (
      SELECT id, row_number() OVER (ORDER BY vecteur <=> ${litteral}::vector, id) AS rang
      FROM eligibles
      ORDER BY vecteur <=> ${litteral}::vector, id
      LIMIT ${CANDIDATS_PAR_METHODE}
    ),
    ${parMots(texte)},
    fusion AS (
      SELECT COALESCE(s.id, w.id) AS id,
             COALESCE(1.0 / (${CONSTANTE_RRF} + s.rang), 0) + COALESCE(1.0 / (${CONSTANTE_RRF} + w.rang), 0) AS score,
             (w.id IS NOT NULL) AS mots_cles
      FROM par_sens s FULL OUTER JOIN par_mots w ON w.id = s.id
    )
    SELECT e.id, e.source_type, e.texte, e.date_source, e.mail_id, e.document_id, e.objet, e.expediteur, e.titre,
           1 - (e.vecteur <=> ${litteral}::vector) AS similarite, x.mots_cles
    FROM fusion x JOIN eligibles e ON e.id = x.id
    ORDER BY x.score DESC, e.id
    LIMIT ${limite}
  `);
  return { fragments: resultat.rows.map(versFragment), parMotsSeulement: false };
}

function versFragment(l: Ligne): FragmentTrouve {
  const similarite = Number(l.similarite);
  const date = enDate(l.date_source);
  const source: SourceFragment =
    l.source_type === "mail"
      ? { type: "mail", id: l.mail_id!, objet: l.objet ?? "", expediteur: l.expediteur ?? "", date }
      : { type: "document", id: l.document_id!, titre: l.titre ?? "", date };
  return { fragmentId: l.id, source, texte: l.texte, similarite, motsCles: l.mots_cles, pertinent: similarite >= SEUIL_PERTINENCE || l.mots_cles };
}
