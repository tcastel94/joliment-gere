// Lecteur OFX (relevés bancaires) : lit les variantes SGML 1.x (valeurs sans balise fermante) et XML 2.x sans
// analyseur XML. Le fichier est décodé (UTF-8 strict, repli Windows-1252), puis les valeurs sont extraites par
// expressions régulières : une valeur s'arrête à la balise suivante ou à la fin de la ligne.
// Les montants sont lus en centimes entiers, sans jamais passer par un flottant. Les messages d'`ErreurOfx` sont
// destinés à l'utilisateur et ne contiennent jamais de donnée du fichier.

export type OperationOfx = {
  /** "AAAA-MM-JJ", pris tel quel dans DTPOSTED (aucune conversion de fuseau). */
  jour: string;
  montantCentimes: number;
  libelle: string;
  identifiantBancaire: string | null;
};

export type ReleveOfx = {
  /** "<BANKID>:<ACCTID>" */
  identifiantCompte: string;
  debut: string | null;
  fin: string | null;
  /** LEDGERBAL (comptable), sinon AVAILBAL (disponible). */
  solde: { centimes: number; jour: string; type: "comptable" | "disponible" } | null;
  /** Dans l'ordre du fichier. */
  operations: OperationOfx[];
};

/** Erreur de lecture : le message est affiché tel quel à l'utilisateur. */
export class ErreurOfx extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurOfx";
  }
}

const MSG_ILLISIBLE = "Ce fichier n'est pas un relevé OFX lisible. Vérifiez que vous avez bien téléchargé le relevé au format OFX.";

/** "-12.5" → -1250, "+1234,56" → 123456. Deux décimales au plus, `.` ou `,`, aucun séparateur de milliers. */
export function centimesDepuisDecimal(texte: string): number {
  const m = /^([+-])?(\d+)(?:[.,](\d{1,2}))?$/.exec(texte.trim());
  if (!m) throw new ErreurOfx("Un montant du fichier n'a pas un format reconnu.");
  const centimes = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(centimes)) throw new ErreurOfx("Un montant du fichier est trop grand.");
  return m[1] === "-" && centimes !== 0 ? -centimes : centimes;
}

/** Décode en UTF-8 strict, sinon en Windows-1252 (cas des fichiers SGML des banques). */
function decoder(octets: Buffer): string {
  let texte: string;
  try {
    texte = new TextDecoder("utf-8", { fatal: true }).decode(octets);
  } catch {
    texte = new TextDecoder("windows-1252").decode(octets);
  }
  return texte.replace(/^﻿/, "");
}

function decoderEntites(valeur: string): string {
  return valeur
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Valeur de la première balise `<nom>` du bloc (jusqu'au prochain `<` ou fin de ligne), ou null. */
function valeur(bloc: string, nom: string): string | null {
  const m = new RegExp(`<${nom}>([^<\\r\\n]*)`, "i").exec(bloc);
  if (!m) return null;
  const v = decoderEntites(m[1] ?? "").trim();
  return v === "" ? null : v;
}

/** "AAAAMMJJ…" → "AAAA-MM-JJ" (8 premiers caractères, vérifiés comme une vraie date). */
function jourDepuisDate(texte: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(texte.trim());
  if (m) {
    const [, a, mo, j] = m;
    const d = new Date(Date.UTC(Number(a), Number(mo) - 1, Number(j)));
    if (d.getUTCFullYear() === Number(a) && d.getUTCMonth() === Number(mo) - 1 && d.getUTCDate() === Number(j)) {
      return `${a}-${mo}-${j}`;
    }
  }
  throw new ErreurOfx("Une date du fichier n'a pas un format reconnu.");
}

function jourOptionnel(bloc: string, nom: string): string | null {
  const v = valeur(bloc, nom);
  return v === null ? null : jourDepuisDate(v);
}

/** Solde d'un bloc LEDGERBAL / AVAILBAL, ou null s'il est absent. */
function lireSolde(texte: string, balise: string, type: "comptable" | "disponible"): ReleveOfx["solde"] {
  const m = new RegExp(`<${balise}>([\\s\\S]*?)(?=</${balise}>|<LEDGERBAL>|<AVAILBAL>|</STMTRS>|$)`, "i").exec(texte);
  if (!m) return null;
  const montant = valeur(m[1] ?? "", "BALAMT");
  const date = valeur(m[1] ?? "", "DTASOF");
  if (montant === null || date === null) throw new ErreurOfx("Le solde du fichier est incomplet.");
  return { centimes: centimesDepuisDecimal(montant), jour: jourDepuisDate(date), type };
}

function lireOperation(bloc: string): OperationOfx {
  const montant = valeur(bloc, "TRNAMT");
  const date = valeur(bloc, "DTPOSTED");
  if (montant === null || date === null) throw new ErreurOfx("Une opération du fichier n'a pas de montant ou de date.");
  const libelle = [valeur(bloc, "NAME"), valeur(bloc, "MEMO")]
    .filter((p): p is string => p !== null)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    jour: jourDepuisDate(date),
    montantCentimes: centimesDepuisDecimal(montant),
    libelle,
    identifiantBancaire: valeur(bloc, "FITID"),
  };
}

/** Lit un relevé OFX (SGML 1.x ou XML 2.x) d'un seul compte bancaire. */
export function lireOfx(octets: Buffer): ReleveOfx {
  if (octets.length === 0) throw new ErreurOfx("Le fichier est vide.");
  const texte = decoder(octets);
  if (!/<OFX[\s>]/i.test(texte)) throw new ErreurOfx(MSG_ILLISIBLE);

  // Un relevé de carte ou de placement est refusé même s'il accompagne un relevé de compte : le fichier ne serait
  // importé qu'à moitié.
  if (/<(CCSTMTRS|INVSTMTRS)>/i.test(texte)) {
    throw new ErreurOfx("Ce fichier ne concerne pas un compte bancaire (carte ou placement) : il n'est pas pris en charge.");
  }
  const nbReleves = (texte.match(/<STMTRS>/gi) ?? []).length;
  if (nbReleves === 0) throw new ErreurOfx(MSG_ILLISIBLE);
  if (nbReleves > 1) throw new ErreurOfx("Ce fichier contient plusieurs comptes ; importez un relevé par compte.");
  // Montants en centimes d'euro uniquement : une autre devise déclarée est refusée (absente = euro).
  const devise = valeur(texte, "CURDEF");
  if (devise !== null && devise.toUpperCase() !== "EUR") {
    throw new ErreurOfx("Ce relevé n'est pas en euros : il n'est pas pris en charge.");
  }

  const idBanque = valeur(texte, "BANKID");
  const idCompte = valeur(texte, "ACCTID");
  if (idBanque === null || idCompte === null) throw new ErreurOfx("Le fichier n'indique pas à quel compte il se rapporte.");

  const operations = [...texte.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi)].map((m) =>
    lireOperation(m[1] ?? ""),
  );
  const solde = lireSolde(texte, "LEDGERBAL", "comptable") ?? lireSolde(texte, "AVAILBAL", "disponible");
  if (operations.length === 0 && solde === null) throw new ErreurOfx("Ce fichier ne contient ni opération ni solde.");

  return {
    identifiantCompte: `${idBanque}:${idCompte}`,
    debut: jourOptionnel(texte, "DTSTART"),
    fin: jourOptionnel(texte, "DTEND"),
    solde,
    operations,
  };
}
