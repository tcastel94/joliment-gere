// Garde des chiffres de l'assistant : l'IA ne calcule jamais un chiffre affiché. Chaque nombre d'une réponse doit
// figurer, avec la même VALEUR, dans au moins un des fragments que la réponse cite ; sinon il est renvoyé comme
// « non justifié » et la réponse est écartée (pas de réponse fiable).
// Comparaison par valeur typée, jamais par morceaux de chiffres (« 20 € » n'est pas justifié par « 84,20 € ») :
// - montant (décimale « , » ou « . », ou suivi de €/EUR/euros ; milliers séparés par espace, espace insécable ou
//   point) : valeur décimale exacte (« 84,2 € » ≡ « 84,20 » ≡ « 84.20 ») ;
// - pourcentage (« 3,5 % ») : valeur décimale ;
// - date : (année, mois, jour), écrite « 12/03/2026 », « 12-03-2026 », « 2026-03-12 », « 12 mars 2026 », « 1er avril
//   2026 » ; aussi « 12 mars » (jour, mois) et « mars 2026 » (mois, année) ;
// - année seule (1900 à 2100) : acceptée seulement si elle figure comme année dans un fragment cité ;
// - autre entier (nombre de factures, groupe d'un IBAN espacé…) : chiffres sans zéros de tête, chiffres isolés compris ;
// - mot mêlant lettres et chiffres (« FA12345 », « F2 », IBAN collé, « 12h30 ») : le mot entier, comparé exactement
//   (casse ignorée) ; un fragment « FA12345 » ne justifie donc pas « 12345 » seul (choix strict) ;
// - signe d'un montant conservé (« -84,20 € » ≠ « 84,20 € ») ; « 85 k€ » ≡ « 85 000 € ».
// Les marqueurs de citation (« [1] », « [1, 2] », « [1-3] ») ne sont pas des chiffres affirmés.

const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
/** Noms de mois avec ou sans accents (février/fevrier, août/aout, décembre/decembre). */
const MOTIF_MOIS = "janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre";

/** Marqueur de citation : un ou plusieurs numéros ou plages entre crochets. */
const MOTIF_CITATION = /\[\s*\d+(?:\s*[-–]\s*\d+)?(?:\s*[,;]\s*\d+(?:\s*[-–]\s*\d+)?)*\s*\]/g;

/**
 * Jetons reconnus, dans l'ordre de priorité (à une même position, la première alternative qui convient l'emporte).
 * Les bornes (?<![\p{L}\d]) et (?![\p{L}\d]) évitent de prendre un morceau de mot ou de nombre.
 */
const MOTIF_JETON = new RegExp(
  [
    // Date ISO aaaa-mm-jj.
    String.raw`(?<iso>(?<![\p{L}\d])(?<isoA>\d{4})-(?<isoM>\d{1,2})-(?<isoJ>\d{1,2})(?![\p{L}\d]))`,
    // Date jj/mm/aaaa, jj-mm-aaaa, jj.mm.aaaa (année sur 2 ou 4 chiffres).
    String.raw`(?<num>(?<![\p{L}\d])(?<numJ>\d{1,2})(?<sep>[/.-])(?<numM>\d{1,2})\k<sep>(?<numA>\d{4}|\d{2})(?![\p{L}\d]))`,
    // Date en lettres « 12 mars 2026 », « 1er avril », année facultative.
    String.raw`(?<ecrite>(?<![\p{L}\d])(?<ecJ>\d{1,2})(?:er)?\s+(?<ecM>${MOTIF_MOIS})(?:\s+(?<ecA>\d{4}))?(?![\p{L}\d]))`,
    // Mois et année « mars 2026 ».
    String.raw`(?<moisAnnee>(?<![\p{L}\d])(?<maM>${MOTIF_MOIS})\s+(?<maA>\d{4})(?![\p{L}\d]))`,
    // Nombre : signe facultatif, milliers groupés par 3 ou suite de chiffres, décimales « ,x » ou « .xx », puis unité
    // (%, €, EUR, euros, avec « k » = milliers) ; sans unité, il ne doit pas être collé à une lettre (sinon : alnum).
    String.raw`(?<nombre>(?<![\p{L}\d])(?<valeur>(?<signe>[-−]\s?)?(?<entier>\d{1,3}(?:[   .]\d{3})+(?!\d)|\d+)(?:,(?<decV>\d+)|\.(?<decP>\d{1,2})(?!\d))?)(?:\s*(?<unite>%|(?<kilo>k\s*)?(?:€|EUR(?![\p{L}])|euros?(?![\p{L}])))|(?![\p{L}\d])))`,
    // Mot mêlant lettres et chiffres (référence « FA12345 », « F2 », IBAN collé, « 12h30 ») : comparé tel quel.
    String.raw`(?<alnum>(?<![\p{L}\d])[\p{L}\d]*(?:\p{L}\d|\d\p{L})[\p{L}\d]*)`,
  ].join("|"),
  "giu",
);

type Jeton = { ecrit: string; cle: string; cles: string[] };

const sansAccents = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const numeroMois = (nom: string) => MOIS.indexOf(sansAccents(nom)) + 1;
const deux = (n: number) => String(n).padStart(2, "0");
const sansZerosDeTete = (s: string) => s.replace(/^0+(?=\d)/, "");
const estAnnee = (s: string) => /^\d{4}$/.test(s) && Number(s) >= 1900 && Number(s) <= 2100;

/** Valeur décimale exacte normalisée : « 1 234,50 » → « 1234.5 », « 84,00 » → « 84 ». */
function valeurDecimale(entier: string, decimales = ""): string {
  const e = sansZerosDeTete(entier.replace(/\D/g, ""));
  const d = decimales.replace(/0+$/, "");
  return d ? `${e}.${d}` : e;
}

/** Valeur décimale normalisée multipliée par 1 000 (« 1.5 » → « 1500 »), sans flottant. */
function foisMille(v: string): string {
  const [e, d = ""] = v.split(".");
  const dec = d.padEnd(3, "0");
  return valeurDecimale(`${e}${dec.slice(0, 3)}`, dec.slice(3));
}

/** Clés d'une date complète : elle justifie aussi « 12 mars », « mars 2026 » et l'année seule. */
function clesDate(a: number, m: number, j: number): string[] {
  return [`D:${a}-${deux(m)}-${deux(j)}`, `J:${deux(m)}-${deux(j)}`, `M:${a}-${deux(m)}`, `A:${a}`];
}

/**
 * Découpe un texte en jetons typés. `cle` = clé que doit trouver un nombre de la RÉPONSE ; `cles` = clés qu'un
 * nombre d'un FRAGMENT met à disposition (un entier « 84 » justifie aussi « 84 € » : même valeur).
 */
function jetons(texte: string): Jeton[] {
  const resultat: Jeton[] = [];
  for (const m of texte.replace(MOTIF_CITATION, " ").matchAll(MOTIF_JETON)) {
    const g = m.groups!;
    const ecrit = m[0].trim();
    if (g.iso || g.num) {
      const a = Number(g.iso ? g.isoA : g.numA!.length === 2 ? `20${g.numA}` : g.numA);
      const mo = Number(g.iso ? g.isoM : g.numM);
      const j = Number(g.iso ? g.isoJ : g.numJ);
      if (mo >= 1 && mo <= 12 && j >= 1 && j <= 31) {
        const cles = clesDate(a, mo, j);
        resultat.push({ ecrit, cle: cles[0]!, cles });
        continue;
      }
      // Date impossible (ex. 45/13/2026) : on la vérifie comme une suite de chiffres.
      const cle = `I:${sansZerosDeTete(ecrit.replace(/\D/g, ""))}`;
      resultat.push({ ecrit, cle, cles: [cle] });
    } else if (g.ecrite) {
      const mo = numeroMois(g.ecM!);
      const j = Number(g.ecJ);
      if (g.ecA) {
        const cles = clesDate(Number(g.ecA), mo, j);
        resultat.push({ ecrit, cle: cles[0]!, cles });
      } else {
        const cle = `J:${deux(mo)}-${deux(j)}`;
        resultat.push({ ecrit, cle, cles: [cle] });
      }
    } else if (g.moisAnnee) {
      const cle = `M:${g.maA}-${deux(numeroMois(g.maM!))}`;
      resultat.push({ ecrit, cle, cles: [cle, `A:${g.maA}`] });
    } else if (g.nombre) {
      // Le nombre rendu est celui écrit, sans son unité (« 168,40 € » → « 168,40 »).
      const decimales = g.decV ?? g.decP;
      const chiffres = g.valeur!;
      const absolue = g.kilo !== undefined ? foisMille(valeurDecimale(g.entier!, decimales)) : valeurDecimale(g.entier!, decimales);
      // Le signe ne compte que pour un montant ou un pourcentage (« -84,20 € » ≠ « 84,20 € ») ; « 0 » n'a pas de signe.
      const v = g.signe && absolue !== "0" && (decimales !== undefined || g.unite) ? `-${absolue}` : absolue;
      if (g.unite === "%") {
        resultat.push({ ecrit: chiffres, cle: `P:${v}`, cles: [`P:${v}`] });
      } else if (decimales !== undefined || g.unite) {
        // Montant ; un montant rond justifie aussi l'entier de même valeur (« 84,00 € » → « 84 »).
        resultat.push({ ecrit: chiffres, cle: `E:${v}`, cles: v.includes(".") ? [`E:${v}`] : [`E:${v}`, `I:${v}`] });
      } else {
        const brut = g.entier!;
        const v = absolue;
        const cles = [`I:${v}`, `E:${v}`];
        if (estAnnee(brut)) cles.push(`A:${brut}`);
        resultat.push({ ecrit: chiffres, cle: estAnnee(brut) ? `A:${brut}` : `I:${v}`, cles });
      }
    } else if (g.alnum) {
      // Référence alphanumérique : clé exacte (casse ignorée) ; un seul chiffre différent la rend non justifiée.
      const cle = `R:${g.alnum.toUpperCase()}`;
      resultat.push({ ecrit, cle, cles: [cle] });
    }
  }
  return resultat;
}

/** Numéros cités dans le texte, toutes formes de marqueurs (« [1] », « [1, 2] », « [1-3] »), triés, sans doublon. */
export function numerosCites(texte: string): number[] {
  const numeros = new Set<number>();
  for (const marqueur of texte.matchAll(MOTIF_CITATION)) {
    for (const partie of marqueur[0].slice(1, -1).split(/[,;]/)) {
      const [a, b] = partie.split(/[-–]/).map((x) => Number(x.trim()));
      if (b === undefined) numeros.add(a!);
      // Plage inversée ou démesurée (> 50 numéros) : seules les bornes, qui seront jugées hors de 1..n.
      else if (b < a! || b - a! > 50) [a!, b].forEach((x) => numeros.add(x));
      else for (let x = a!; x <= b; x++) numeros.add(x);
    }
  }
  return [...numeros].sort((x, y) => x - y);
}

/** Nombres de `reponse` absents (par valeur) de tous les `fragmentsCites`, tels qu'écrits dans la réponse, sans doublon. */
export function chiffresNonJustifies(reponse: string, fragmentsCites: string[]): string[] {
  const disponibles = new Set<string>();
  for (const f of fragmentsCites) for (const j of jetons(f)) for (const c of j.cles) disponibles.add(c);
  const absents: string[] = [];
  for (const j of jetons(reponse)) if (!disponibles.has(j.cle) && !absents.includes(j.ecrit)) absents.push(j.ecrit);
  return absents;
}
