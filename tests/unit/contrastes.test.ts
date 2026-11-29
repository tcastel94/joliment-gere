// Contrastes WCAG de la palette de l'interface (direction A) et cohérence avec globals.css.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contraste, PALETTE } from "@/lib/theme/jetons";

describe("contraste", () => {
  it("noir sur blanc vaut 21", () => {
    expect(contraste("#ffffff", "#000000")).toBeCloseTo(21, 1);
  });
});

describe.each(["clair", "sombre"] as const)("palette %s", (nom) => {
  const p = PALETTE[nom];
  it.each([
    ["texte/fond", p.texte, p.fond],
    ["texte/carte", p.texte, p.carte],
    ["discret/carte", p.discret, p.carte],
    ["discret/fond", p.discret, p.fond],
    ["lien/carte", p.lien, p.carte],
    ["surAccent/accent", p.surAccent, p.accent],
  ])("%s ≥ 4,5", (_n, a, b) => {
    expect(contraste(a, b)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("globals.css", () => {
  const css = readFileSync("src/app/globals.css", "utf8").toLowerCase();
  it("contient chaque valeur de la palette", () => {
    for (const jeu of Object.values(PALETTE)) {
      for (const valeur of Object.values(jeu)) expect(css).toContain(valeur.toLowerCase());
    }
  });
});
