// Tests unitaires de l'empreinte de dédoublonnage : stable, sensible aux quatre paramètres.
import { expect, test } from "vitest";
import { empreinteOperation } from "@/lib/comptes/empreinte";

const base = empreinteOperation("compte-1", "2024-01-03", -1250, 0);

test("sha256 hexadécimal, stable", () => {
  expect(base).toMatch(/^[0-9a-f]{64}$/);
  expect(empreinteOperation("compte-1", "2024-01-03", -1250, 0)).toBe(base);
});
test.each([
  ["compte", () => empreinteOperation("compte-2", "2024-01-03", -1250, 0)],
  ["jour", () => empreinteOperation("compte-1", "2024-01-04", -1250, 0)],
  ["montant", () => empreinteOperation("compte-1", "2024-01-03", 1250, 0)],
  ["rang", () => empreinteOperation("compte-1", "2024-01-03", -1250, 1)],
])("change avec le %s", (_nom, calculer) => expect(calculer()).not.toBe(base));
