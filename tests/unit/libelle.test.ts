// Tests unitaires du libellé normalisé et des conversions jour <-> instant (minuit Europe/Paris).
import { describe, expect, test } from "vitest";
import { instantDuJour, jourDeParis, normaliserLibelle } from "@/lib/comptes/libelle";

describe("normaliserLibelle", () => {
  test("exemple fabriqué", () =>
    expect(normaliserLibelle("Prlv SEPA Énergie Exemple 12/03 réf. 889123")).toBe("PRLV SEPA ENERGIE EXEMPLE REF"));
  test("deux libellés ne différant que par des chiffres donnent le même résultat", () =>
    expect(normaliserLibelle("CB Boulangerie 03/01 carte 4521")).toBe(normaliserLibelle("CB Boulangerie 17/02 carte 9987")));
  test("chiffres avec séparateurs internes retirés", () =>
    expect(normaliserLibelle("VIR 12.50 10-11 08:30 Loyer")).toBe("VIR LOYER"));
  test("ponctuation remplacée par une espace, espaces réduits", () =>
    expect(normaliserLibelle("  CB*Café,  d'Exemple --  ")).toBe("CB CAFE D EXEMPLE"));
  test("chaîne vide", () => expect(normaliserLibelle("")).toBe(""));
  test("que des chiffres", () => expect(normaliserLibelle("12/03 889123")).toBe(""));
});

describe("jours de Paris", () => {
  test("minuit de Paris, heure d'hiver puis d'été", () => {
    expect(instantDuJour("2026-01-15").toISOString()).toBe("2026-01-14T23:00:00.000Z");
    expect(instantDuJour("2026-07-15").toISOString()).toBe("2026-07-14T22:00:00.000Z");
  });
  test.each(["2026-03-29", "2026-10-25", "2024-12-31", "2024-01-01"])("aller-retour %s", (jour) =>
    expect(jourDeParis(instantDuJour(jour))).toBe(jour),
  );
  test("jourDeParis coupe en heure de Paris", () =>
    expect(jourDeParis(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01"));
  test("refuse un jour mal formé", () => {
    expect(() => instantDuJour("29/03/2026")).toThrow();
    expect(() => instantDuJour("2026-02-30")).toThrow();
  });
});
