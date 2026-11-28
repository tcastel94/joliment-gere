// Dates : tout est stocké en UTC (timestamptz) et affiché / découpé en heure de Paris (Europe/Paris).
import { TZDate } from "@date-fns/tz";
import { format, startOfMonth } from "date-fns";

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
