// Calcul du prochain lot de la relève IMAP. Les mails neufs (UID au-dessus de `uidHaut`) passent avant l'historique,
// qui se lit du plus récent au plus ancien (UID décroissants) jusqu'à l'UID 1. Fonction pure.
export type CurseurImap = { uidValidity: number; uidHaut: number; uidBas: number; totalBoite: number };

export type LotImap = { mode: "nouveaux"; de: number; a: number } | { mode: "historique"; de: number; a: number } | { mode: "fini" };

/** `de` et `a` sont des bornes d'UID incluses (`de` ≤ `a` pour « nouveaux », `de` ≥ `a` pour « historique »). */
export function prochainLot(
  c: { uidValidity: number; uidHaut: number; uidBas: number } | null,
  boite: { uidValidity: number; uidSuivant: number },
  taille: number,
): LotImap {
  const dernierUid = boite.uidSuivant - 1;
  const historiqueDepuis = (de: number): LotImap =>
    de < 1 ? { mode: "fini" } : { mode: "historique", de, a: Math.max(1, de - taille + 1) };

  // Pas de curseur, ou les UID ont été renumérotés (UIDVALIDITY changé) : on repart du haut.
  if (!c || c.uidValidity !== boite.uidValidity) return historiqueDepuis(dernierUid);
  if (dernierUid > c.uidHaut) {
    return { mode: "nouveaux", de: c.uidHaut + 1, a: Math.min(dernierUid, c.uidHaut + taille) };
  }
  return historiqueDepuis(c.uidBas - 1);
}
