// Analyse d'un mail brut (source RFC 822) : expéditeur, destinataires, objet, date, texte lisible et pièces jointes.
// Le HTML seul est converti en texte brut par mailparser ; un .eml joint reste une pièce jointe (jamais développé).
import { createHash } from "node:crypto";
import { simpleParser, type AddressObject } from "mailparser";

export type MailAnalyse = {
  expediteur: string;
  destinataires: string[];
  objet: string;
  date: Date | null;
  texte: string;
  pieces: { nom: string; type: string; taille: number; sha256: string; contenu: Buffer; enLigne: boolean }[];
  entetes: { listUnsubscribe: boolean; precedence: string | null };
};

/** PostgreSQL refuse le caractère NUL dans un texte : on le retire. */
const nettoyer = (s: string) => s.replaceAll("\u0000", "");

function adresses(champ: AddressObject | AddressObject[] | undefined): string[] {
  const liste = champ === undefined ? [] : Array.isArray(champ) ? champ : [champ];
  return liste.flatMap((o) => o.value.map((a) => nettoyer(a.address?.toLowerCase() ?? "")).filter((a) => a !== ""));
}

export async function analyserMail(source: Buffer): Promise<MailAnalyse> {
  const p = await simpleParser(source);
  const precedence = p.headers.get("precedence");
  return {
    expediteur: adresses(p.from)[0] ?? "",
    destinataires: adresses(p.to),
    objet: nettoyer(p.subject ?? ""),
    date: p.date && !Number.isNaN(p.date.getTime()) ? p.date : null,
    texte: nettoyer((p.text ?? "").trim()),
    pieces: p.attachments.map((a, i) => ({
      nom: nettoyer(a.filename ?? `piece-${i + 1}`),
      type: nettoyer(a.contentType),
      taille: a.content.length,
      sha256: createHash("sha256").update(a.content).digest("hex"),
      contenu: a.content,
      enLigne: a.contentDisposition === "inline" || a.related === true,
    })),
    entetes: {
      // mailparser range List-Unsubscribe sous la clé structurée « list ».
      listUnsubscribe: p.headers.has("list") || p.headers.has("list-unsubscribe"),
      precedence: typeof precedence === "string" ? nettoyer(precedence) : null,
    },
  };
}
