// Garde des chiffres de l'assistant : l'IA ne calcule jamais un chiffre affiché. Chaque nombre d'une réponse (montant,
// date, entier d'au moins deux chiffres) doit figurer dans au moins un des fragments que la réponse cite ; sinon il est
// renvoyé comme « non justifié » et la réponse est écartée (pas de réponse fiable). Comparaison sur les seuls chiffres
// (espaces, points, virgules et barres retirés) : « 1 234,56 » est trouvé dans « 1234,56 ».

/**
 * Un nombre tel qu'écrit : date jj/mm/aaaa, nombre avec séparateurs de milliers (espace, espace insécable, point),
 * ou nombre simple avec décimales facultatives. L'ordre des alternatives compte (la date d'abord).
 */
const MOTIF_NOMBRE = /\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,3}(?:[   .]\d{3})+(?:,\d+)?|\d+(?:[,.]\d+)?/g;
/** Numéro de citation « [n] » : ce n'est pas un chiffre affirmé. */
const MOTIF_CITATION = /\[\d+\]/g;

const chiffresSeuls = (s: string) => s.replace(/\D/g, "");

/** Formes normalisées acceptées dans un fragment : chaque nombre écrit, et chaque suite de chiffres isolée. */
function formesDuFragment(texte: string): Set<string> {
  const formes = new Set<string>();
  for (const m of texte.matchAll(MOTIF_NOMBRE)) formes.add(chiffresSeuls(m[0]));
  // Suites brutes : « 12 mars 2026 » dans une réponse est justifié par « 12/03/2026 » (12 et 2026 y figurent).
  for (const m of texte.matchAll(/\d+/g)) formes.add(m[0]);
  return formes;
}

/** Nombres de `reponse` absents de tous les `fragmentsCites`, tels qu'écrits dans la réponse, sans doublon. */
export function chiffresNonJustifies(reponse: string, fragmentsCites: string[]): string[] {
  const formes = new Set<string>();
  for (const f of fragmentsCites) for (const x of formesDuFragment(f)) formes.add(x);

  const absents: string[] = [];
  for (const m of reponse.replace(MOTIF_CITATION, " ").matchAll(MOTIF_NOMBRE)) {
    const ecrit = m[0];
    const chiffres = chiffresSeuls(ecrit);
    // Un chiffre isolé (« 3 factures ») n'est pas vérifié ; un décimal ou une date l'est toujours.
    if (chiffres.length < 2 && /^\d+$/.test(ecrit)) continue;
    if (!formes.has(chiffres) && !absents.includes(ecrit)) absents.push(ecrit);
  }
  return absents;
}
