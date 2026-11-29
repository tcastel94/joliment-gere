// Contrastes WCAG de la palette de l'interface (direction A) et cohérence avec globals.css.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { valeurAnimee } from "@/lib/compteur";
import { contraste, PALETTE } from "@/lib/theme/jetons";

describe("contraste", () => {
  it("noir sur blanc vaut 21", () => {
    expect(contraste("#ffffff", "#000000")).toBeCloseTo(21, 1);
  });
});

describe.each(["clair", "sombre"] as const)("palette %s", (nom) => {
  const p = PALETTE[nom];
  const paires: [string, string, string][] = [];
  for (const [nomT, t] of [["texte", p.texte], ["discret", p.discret], ["lien", p.lien]] as const) {
    for (const [nomF, f] of [["fond", p.fond], ["carte", p.carte], ["douce", p.douce]] as const) paires.push([`${nomT}/${nomF}`, t, f]);
  }
  paires.push(["surAccent/accent", p.surAccent, p.accent]);
  paires.push(["blanc/vedetteDebut", "#ffffff", p.vedetteDebut]);
  paires.push(["blanc/vedetteFin", "#ffffff", p.vedetteFin]);
  paires.push(["pdfTexte/pdfFond", p.pdfTexte, p.pdfFond]);
  it.each(paires)("%s ≥ 4,5", (_n, a, b) => {
    expect(contraste(a, b)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("globals.css", () => {
  const brut = readFileSync("src/app/globals.css", "utf8").toLowerCase();
  it("contient chaque valeur de la palette", () => {
    for (const jeu of Object.values(PALETTE)) {
      for (const valeur of Object.values(jeu)) expect(brut).toContain(valeur.toLowerCase());
    }
  });
  it("associe clair et sombre dans le bon sens pour les jetons principaux", () => {
    const attendus: Record<string, keyof typeof PALETTE.clair> = {
      "--background": "fond",
      "--card": "carte",
      "--foreground": "texte",
      "--muted-foreground": "discret",
      "--border": "trait",
      "--douce": "douce",
      "--lien": "lien",
      "--vignette-pdf": "pdfFond",
      "--vignette-pdf-texte": "pdfTexte",
    };
    for (const [variable, cle] of Object.entries(attendus)) {
      const m = brut.match(new RegExp(`${variable}:\\s*light-dark\\(\\s*(#[0-9a-f]{6})\\s*,\\s*(#[0-9a-f]{6})\\s*\\)`));
      expect(m, variable).not.toBeNull();
      expect(m![1], `${variable} clair`).toBe(PALETTE.clair[cle]);
      expect(m![2], `${variable} sombre`).toBe(PALETTE.sombre[cle]);
    }
  });
});

describe("valeurAnimee", () => {
  it("part de depuis, arrive à vers, et ne dépasse pas", () => {
    expect(valeurAnimee(0, 1000, 0)).toBe(0);
    expect(valeurAnimee(0, 1000, 1)).toBe(1000);
    expect(valeurAnimee(400, 1000, 0)).toBe(400);
    expect(valeurAnimee(400, 1000, 2)).toBe(1000);
    expect(valeurAnimee(1000, 400, 1)).toBe(400);
  });
});
