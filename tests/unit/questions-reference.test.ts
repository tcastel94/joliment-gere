// Tests du verdict automatique des questions de référence et du refus d'un fichier situé dans le dépôt.
import { mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ResultatQuestion } from "@/lib/assistant/moteur";
import { estDansLeDepot, noterReponse } from "@/lib/assistant/notation";

const reponse = (texte: string, source: { objet: string; expediteur: string } | { titre: string }): ResultatQuestion => ({
  type: "reponse",
  questionId: "q1",
  texte,
  modele: "m",
  externe: false,
  sources: [
    {
      numero: 1,
      extrait: "…",
      source:
        "titre" in source
          ? { type: "document", id: "d1", titre: source.titre, date: null }
          : { type: "mail", id: "m1", objet: source.objet, expediteur: source.expediteur, date: null },
    },
  ],
});

describe("noterReponse", () => {
  it("juste : tous les mots attendus et la source attendue citée (accents et casse ignorés)", () => {
    const r = reponse("Le loyer est de 850 € par mois [1].", { titre: "Bail Appartement" });
    expect(noterReponse(r, ["loyer", "850"], "bail appartement")).toBe("juste");
    expect(noterReponse(reponse("L'échéance est le 5.", { titre: "Prêt" }), ["ÉCHÉANCE"], "pret")).toBe("juste");
  });
  it("source reconnue dans l'expéditeur ou l'objet d'un mail", () => {
    const r = reponse("Montant 42 [1].", { objet: "Facture mars", expediteur: "contact@exemple.test" });
    expect(noterReponse(r, ["42"], "exemple.test")).toBe("juste");
    expect(noterReponse(r, ["42"], "facture")).toBe("juste");
  });
  it("a_relire : mot manquant, source non citée, ou réponse non résolue", () => {
    const r = reponse("Le loyer est de 850.", { titre: "Bail" });
    expect(noterReponse(r, ["loyer", "900"], "bail")).toBe("a_relire");
    expect(noterReponse(r, ["loyer"], "assurance")).toBe("a_relire");
    expect(noterReponse({ type: "secours_propose", questionId: "q", raison: "pas_de_reponse_fiable" }, [], "x")).toBe("a_relire");
    expect(noterReponse({ type: "indisponible", questionId: "q", raison: "ollama_indisponible" }, [], "x")).toBe("a_relire");
    expect(noterReponse({ type: "plafond_atteint", questionId: "q" }, [], "x")).toBe("a_relire");
  });
  it("rien_trouve", () => {
    expect(noterReponse({ type: "rien_trouve", questionId: "q" }, ["a"], "b")).toBe("rien_trouve");
  });
});

describe("estDansLeDepot", () => {
  it("refuse un fichier du dépôt et accepte un fichier extérieur", () => {
    expect(estDansLeDepot(join(process.cwd(), "package.json"))).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "jg-qr-"));
    const f = join(dir, "q.json");
    writeFileSync(f, "[]");
    expect(estDansLeDepot(f)).toBe(false);
  });
  it("suit les liens symboliques vers le dépôt", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "jg-qr-")));
    const lien = join(dir, "lien.json");
    symlinkSync(join(process.cwd(), "package.json"), lien);
    expect(estDansLeDepot(lien)).toBe(true);
  });
});
