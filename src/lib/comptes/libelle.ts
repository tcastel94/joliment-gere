// Libellé normalisé d'une opération bancaire (pour reconnaître une dépense récurrente malgré les dates et références
// qui changent) et conversions entre un jour "AAAA-MM-JJ" et l'instant de minuit à Paris.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { ZONE_PARIS } from "@/lib/dates";

/** Majuscules, accents retirés, suites de chiffres (avec `/ . - :` internes) retirées, ponctuation en espace. */
export function normaliserLibelle(libelle: string): string {
  return libelle
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/\d+(?:[/.\-:]\d+)*/g, " ")
    .replace(/[^A-Z]+/g, " ")
    .trim();
}

/** "2026-03-29" → instant de minuit, heure de Paris, ce jour-là (la date doit exister). */
export function instantDuJour(jour: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(jour);
  if (!m) throw new Error("Jour attendu au format AAAA-MM-JJ.");
  const [annee, mois, j] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const instant = new TZDate(annee, mois - 1, j, 0, 0, 0, ZONE_PARIS);
  if (jourDeParis(new Date(instant.getTime())) !== jour) throw new Error("Ce jour n'existe pas.");
  return new Date(instant.getTime());
}

/** Inverse d'`instantDuJour` : le jour "AAAA-MM-JJ" de l'instant, en heure de Paris. */
export function jourDeParis(instant: Date): string {
  return format(new TZDate(instant, ZONE_PARIS), "yyyy-MM-dd");
}
