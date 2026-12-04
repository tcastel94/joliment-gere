// Texte du compte rendu de l'import du classeur : bilan des corrections du référentiel (revue finale I-4) et
// avertissement des relevés d'avant 2024 déjà en base (I-3), à blanc et après l'import ; aucune donnée du classeur.
import { describe, expect, test } from "vitest";
import { lignesCompteRendu } from "@/lib/classeur/compte-rendu";
import type { CompteRenduClasseur } from "@/lib/classeur/import";

const base: CompteRenduClasseur = { parAnnee: {}, aDecider: 0, relevesAvantBascule: { operations: 0, comptes: 0 } };

describe("compte rendu de l'import du classeur", () => {
  test("à blanc, avec des relevés d'avant 2024 : l'avertissement annonce le refus et l'option", () => {
    const lignes = lignesCompteRendu({ ...base, relevesAvantBascule: { operations: 12, comptes: 2 } }, false);
    expect(lignes).toContain(
      "Attention : 12 opérations de relevés bancaires sont datées d'avant 2024, sur 2 comptes. --appliquer sera refusé : " +
        "réparez d'abord le rattachement (docs/exploitation.md), ou ajoutez --malgre-releves-avant-2024 si ces comptes ne sont pas dans le classeur.",
    );
  });

  test("sans relevé d'avant 2024 : pas d'avertissement", () => {
    expect(lignesCompteRendu(base, false).join("\n")).not.toContain("avant 2024");
  });

  test("après l'import : catégories et biens corrigés comptés", () => {
    const r: CompteRenduClasseur = {
      ...base,
      application: { nouvelles: 0, misesAJour: 0, supprimees: 0, conservees: 0, categoriesModifiees: 2, biensModifies: 1 },
    };
    expect(lignesCompteRendu(r, true)).toContain("Référentiel : 2 catégories dont la nature a été corrigée, 1 bien dont le type a été corrigé.");
  });
});
