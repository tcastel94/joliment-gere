// Recherche hybride pour l'assistant documentaire : combine le sens (similarité cosinus pgvector) et les mots exacts
// (recherche plein texte française) sur les fragments indexés, puis fusionne les deux classements par rangs
// réciproques (RRF, k = 60). Ne renvoie jamais les fragments d'un document remplacé ni d'un mail non « foyer ».
// La question n'est jamais journalisée ni concaténée dans le SQL : elle passe uniquement en paramètre lié.
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { ClientIa } from "@/lib/ia/ollama";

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

export async function rechercher(question: string, o: { limite: number; ia: ClientIa }): Promise<FragmentTrouve[]> {
  const texte = question.trim();
  if (texte === "") return [];
  const limite = Math.min(Math.max(Math.floor(o.limite), 0), LIMITE_MAX);
  if (!Number.isFinite(limite) || limite === 0) return [];

  const [vecteur] = await o.ia.incorporer([texte]);
  if (!vecteur) return [];
  const litteral = `[${vecteur.join(",")}]`;

  // Filtre commun : documents non remplacés, mails « foyer » uniquement.
  const resultat = await db.execute<Ligne>(sql`
    WITH eligibles AS (
      SELECT f.*, m.objet, m.expediteur, d.titre
      FROM fragment f
      LEFT JOIN mail m ON m.id = f.mail_id
      LEFT JOIN document d ON d.id = f.document_id
      WHERE (f.source_type = 'mail' AND m.statut = 'foyer')
         OR (f.source_type = 'document' AND d.remplace_par IS NULL)
    ),
    par_sens AS (
      SELECT id, row_number() OVER (ORDER BY vecteur <=> ${litteral}::vector, id) AS rang
      FROM eligibles
      ORDER BY vecteur <=> ${litteral}::vector, id
      LIMIT ${CANDIDATS_PAR_METHODE}
    ),
    par_mots AS (
      SELECT e.id, row_number() OVER (ORDER BY ts_rank_cd(e.recherche, q.q) DESC, e.id) AS rang
      FROM eligibles e, websearch_to_tsquery('french', ${texte}) AS q(q)
      WHERE e.recherche @@ q.q
      ORDER BY ts_rank_cd(e.recherche, q.q) DESC, e.id
      LIMIT ${CANDIDATS_PAR_METHODE}
    ),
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

  return resultat.rows.map((l): FragmentTrouve => {
    const similarite = Number(l.similarite);
    const date = enDate(l.date_source);
    const source: SourceFragment =
      l.source_type === "mail"
        ? { type: "mail", id: l.mail_id!, objet: l.objet ?? "", expediteur: l.expediteur ?? "", date }
        : { type: "document", id: l.document_id!, titre: l.titre ?? "", date };
    return { fragmentId: l.id, source, texte: l.texte, similarite, motsCles: l.mots_cles, pertinent: similarite >= SEUIL_PERTINENCE || l.mots_cles };
  });
}
