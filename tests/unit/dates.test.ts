// Tests unitaires des dates : début de mois et affichage en heure de Paris (hiver, été, bascule d'octobre), formats
// courts et longs en français.
import { expect, test } from "vitest";
import {
  debutMoisParis,
  formaterDateCourteParis,
  formaterDateHeureLongueParis,
  formaterDateHeureParis,
  formaterDateLongueParis,
  formaterDateParis,
} from "@/lib/dates";

test("début de mois en heure d'hiver", () =>
  expect(debutMoisParis(new Date("2027-03-15T12:00:00Z")).toISOString()).toBe("2027-02-28T23:00:00.000Z"));
test("début de mois après passage à l'heure d'été", () =>
  expect(debutMoisParis(new Date("2027-04-10T12:00:00Z")).toISOString()).toBe("2027-03-31T22:00:00.000Z"));
// Bord de mois juste après minuit à Paris, alors que l'instant UTC est encore la veille (mois précédent).
test("1er avril 00:30 à Paris (heure d'été, encore 31 mars en UTC)", () =>
  expect(debutMoisParis(new Date("2027-03-31T22:30:00Z")).toISOString()).toBe("2027-03-31T22:00:00.000Z"));
test("1er novembre 00:30 à Paris (heure d'hiver, encore 31 octobre en UTC)", () =>
  expect(debutMoisParis(new Date("2026-10-31T23:30:00Z")).toISOString()).toBe("2026-10-31T23:00:00.000Z"));
test("nuit du changement d'heure d'octobre", () =>
  expect(formaterDateHeureParis(new Date("2026-10-25T01:30:00Z"))).toBe("25/10/2026 02:30"));
test("date seule en heure de Paris (minuit passé côté Paris)", () =>
  expect(formaterDateParis(new Date("2026-12-31T23:30:00Z"))).toBe("01/01/2027"));
test("date courte en français, jour de Paris", () =>
  expect(formaterDateCourteParis(new Date("2026-10-04T22:30:00Z"))).toBe("5 oct. 2026"));
test("date longue en français", () => expect(formaterDateLongueParis(new Date("2026-10-12T07:14:00Z"))).toBe("12 octobre 2026"));
test("date et heure longues en français (heure d'été)", () =>
  expect(formaterDateHeureLongueParis(new Date("2026-10-12T07:14:00Z"))).toBe("12 octobre 2026, 09:14"));
