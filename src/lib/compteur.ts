// Calcul pur du compteur animé : valeur affichée à l'instant t (0..1) entre `depuis` et `vers`, ralentie en fin de course.
export function valeurAnimee(depuis: number, vers: number, t: number): number {
  const p = Math.min(1, Math.max(0, t));
  return Math.round(depuis + (vers - depuis) * (1 - Math.pow(1 - p, 3)));
}
