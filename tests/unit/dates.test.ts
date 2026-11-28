// Tests unitaires des dates : début de mois et affichage en heure de Paris (hiver, été, bascule d'octobre).
import { expect, test } from "vitest";
import { debutMoisParis, formaterDateHeureParis, formaterDateParis } from "@/lib/dates";

test("début de mois en heure d'hiver", () =>
  expect(debutMoisParis(new Date("2027-03-15T12:00:00Z")).toISOString()).toBe("2027-02-28T23:00:00.000Z"));
test("début de mois après passage à l'heure d'été", () =>
  expect(debutMoisParis(new Date("2027-04-10T12:00:00Z")).toISOString()).toBe("2027-03-31T22:00:00.000Z"));
test("nuit du changement d'heure d'octobre", () =>
  expect(formaterDateHeureParis(new Date("2026-10-25T01:30:00Z"))).toBe("25/10/2026 02:30"));
test("date seule en heure de Paris (minuit passé côté Paris)", () =>
  expect(formaterDateParis(new Date("2026-12-31T23:30:00Z"))).toBe("01/01/2027"));
