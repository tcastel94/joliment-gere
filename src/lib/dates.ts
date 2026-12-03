// Dates : tout est stocké en UTC (timestamptz) et affiché / découpé en heure de Paris (Europe/Paris).
import { TZDate } from "@date-fns/tz";
import { format, startOfMonth } from "date-fns";
import { fr } from "date-fns/locale";

export const ZONE_PARIS = "Europe/Paris";

/** Instant UTC correspondant au 1er du mois à 00:00 heure de Paris, pour le mois contenant `instant`. */
export function debutMoisParis(instant: Date): Date {
  const local = new TZDate(instant, ZONE_PARIS);
  return new Date(startOfMonth(local).getTime());
}

/** "jj/mm/aaaa" en heure de Paris. */
export function formaterDateParis(instant: Date): string {
  return format(new TZDate(instant, ZONE_PARIS), "dd/MM/yyyy");
}

/** "jj/mm/aaaa hh:mm" en heure de Paris. */
export function formaterDateHeureParis(instant: Date): string {
  return format(new TZDate(instant, ZONE_PARIS), "dd/MM/yyyy HH:mm");
}

/** "5 oct. 2026" en heure de Paris (listes de mails). */
export function formaterDateCourteParis(instant: Date): string {
  return format(new TZDate(instant, ZONE_PARIS), "d MMM yyyy", { locale: fr });
}

/** "12 octobre 2026" en heure de Paris (informations d'un document). */
export function formaterDateLongueParis(instant: Date): string {
  return format(new TZDate(instant, ZONE_PARIS), "d MMMM yyyy", { locale: fr });
}

/** "12 octobre 2026, 09:14" en heure de Paris (en-tête d'un mail). */
export function formaterDateHeureLongueParis(instant: Date): string {
  return format(new TZDate(instant, ZONE_PARIS), "d MMMM yyyy, HH:mm", { locale: fr });
}
