// Tests unitaires des montants : analyse (parserEuros), formatage (formaterEuros) et aller-retour exact.
import { expect, test } from "vitest";
import { ErreurMontant, formaterEuros, parserEuros } from "@/lib/montants";

test.each([
  ["1 234,56 €", 123456], // espaces normaux
  ["1 234,56 €", 123456], // espaces insécables
  ["1 234,56 €", 123456], // espace fine insécable (sortie d'Intl)
  ["-12,5", -1250],
  ["1234.56", 123456],
  ["12", 1200],
  ["0,07", 7],
  ["-0,07 €", -7],
])("parserEuros(%s) = %i", (t, c) => expect(parserEuros(t)).toBe(c));

test.each(["", "abc", "1,2,3", "12,345", "1.234,56", "--5", "12 34", "€", "-", "1,"])(
  "parserEuros refuse %s",
  (t) => expect(() => parserEuros(t)).toThrow(ErreurMontant),
);

test("formaterEuros", () => {
  expect(formaterEuros(123456)).toBe("1 234,56 €");
  expect(formaterEuros(-1250)).toBe("-12,50 €");
  expect(formaterEuros(-0)).toBe("0,00 €");
  expect(() => formaterEuros(12.5)).toThrow();
  expect(() => formaterEuros(Number.NaN)).toThrow();
});

test("aller-retour exact", () => {
  for (const c of [0, 1, 99, 100, 123456, -98765, -1, 100000000]) {
    expect(parserEuros(formaterEuros(c))).toBe(c);
  }
});
