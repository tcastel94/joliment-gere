// Tests unitaires du résumé d'erreur enregistré pour une tâche : nom + message, tronqué, sans paramètres de requête.
import { expect, test } from "vitest";
import { resumerErreur, TAILLE_MAX_ERREUR } from "@/worker/resume-erreur";

test("nom et message de l'erreur", () => {
  expect(resumerErreur(new RangeError("hors limites"))).toBe("RangeError: hors limites");
});

test("erreur de requête Drizzle → seule la cause PostgreSQL est gardée (jamais les paramètres)", () => {
  const cause = Object.assign(new Error('relation "x" does not exist'), { name: "error" });
  const enveloppe = new Error("Failed query: select * from x where cle = $1\nparams: secret-tres-prive", { cause });
  enveloppe.name = "DrizzleQueryError";
  const r = resumerErreur(enveloppe);
  expect(r).toBe('error: relation "x" does not exist');
  expect(r).not.toContain("secret");
});

test("valeur non-Error → libellé générique", () => {
  expect(resumerErreur("chaîne")).toBe("Erreur inconnue");
  expect(resumerErreur(undefined)).toBe("Erreur inconnue");
});

test("tronqué à la taille maximale", () => {
  const r = resumerErreur(new Error("x".repeat(2_000)));
  expect(r.length).toBe(TAILLE_MAX_ERREUR);
  expect(r.endsWith("…")).toBe(true);
});
