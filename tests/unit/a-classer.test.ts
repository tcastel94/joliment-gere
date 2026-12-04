// Tests de rendu de l'écran « À classer » (HTML serveur, sans navigateur ni base) : état vide « Tout est classé. »
// (impossible à atteindre de façon sûre en e2e, où la base est partagée), phrase des virements proposés, période des
// groupes (singulier, un seul mois, élision « d'octobre », mois en heure de Paris) et limite des 50 groupes affichés.
// Les actions serveur sont remplacées par des fonctions vides : seul le rendu est vérifié ici.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GroupeAClasser } from "@/lib/comptes/regles";
import type { PropositionVirement } from "@/lib/comptes/virements";
import { formaterEuros } from "@/lib/montants";

vi.mock("@/app/(app)/comptes/actions", () => ({
  classerGroupeAction: async () => null,
  confirmerVirementAction: async () => null,
}));

const { ListeAClasser, phraseVirement, textePeriode } = await import("@/app/(app)/comptes/a-classer/liste");

/** Texte visible du HTML rendu (balises retirées, espaces insécables normalisés). */
function texte(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/[\u00a0\u202f]|&nbsp;/g, " ").replace(/\s+/g, " ");
}
const espaces = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

const groupe = (n: number): GroupeAClasser => ({
  libelleNormalise: `CB COMMERCE EXEMPLE ${String.fromCharCode(65 + (n % 26))}${n}`,
  sens: "sortie",
  nombre: 1,
  totalCentimes: -1000,
  premier: new Date("2025-03-10T10:00:00Z"),
  dernier: new Date("2025-03-10T10:00:00Z"),
  exemple: `CB Commerce Exemple ${n}`,
});
const rendu = (props: { propositions?: PropositionVirement[]; groupes?: GroupeAClasser[] }) =>
  texte(renderToStaticMarkup(createElement(ListeAClasser, { propositions: [], groupes: [], categories: [], biens: [], ...props })));

describe("ListeAClasser", () => {
  it("rien à classer ni à confirmer : « Tout est classé. »", () => {
    expect(rendu({})).toContain("Tout est classé.");
  });

  it("des groupes : pas d'état vide, période et total signé", () => {
    const t = rendu({ groupes: [groupe(1)] });
    expect(t).not.toContain("Tout est classé.");
    expect(t).toContain("CB Commerce Exemple 1");
    expect(t).toContain("1 opération, en mars 2025");
    expect(t).toContain(espaces(`− ${formaterEuros(1000)}`));
  });

  it("une proposition de virement seule suffit à ne pas afficher l'état vide ; case décochée", () => {
    const html = renderToStaticMarkup(
      createElement(ListeAClasser, {
        propositions: [
          {
            sortieId: "00000000-0000-4000-8000-000000000001",
            entreeId: "00000000-0000-4000-8000-000000000002",
            montantCentimes: 50000,
            jourSortie: "2025-06-03",
            jourEntree: "2025-06-04",
            compteSortie: "Compte A",
            compteEntree: "Compte B",
          },
        ],
        groupes: [],
        categories: [],
        biens: [],
      }),
    );
    expect(texte(html)).not.toContain("Tout est classé.");
    // La case décrit la règle réellement posée : libellé exact et sens, sur chacun des deux comptes (revue finale C-1).
    expect(texte(html)).toContain("Faire pareil à l'avenir pour ces deux libellés");
    expect(texte(html)).toContain(
      "Les prochaines sorties de Compte A et les prochaines entrées sur Compte B portant exactement ces mêmes libellés " +
        "seront classées comme virements entre vos comptes. Les autres libellés ne sont pas concernés.",
    );
    expect(texte(html)).not.toContain("tous les mouvements entre ces deux comptes");
    const caseToujours = /<input[^>]*name="toujours"[^>]*>/.exec(html)?.[0];
    expect(caseToujours).toContain('type="checkbox"');
    expect(caseToujours).not.toContain("checked");
  });

  it("groupe au libellé vide : affiché « Sans libellé », classable comme les autres (mineur 5)", () => {
    const html = renderToStaticMarkup(
      createElement(ListeAClasser, { propositions: [], groupes: [{ ...groupe(1), libelleNormalise: "", exemple: "12345" }], categories: [], biens: [] }),
    );
    expect(texte(html)).toContain("Sans libellé");
    expect(texte(html)).not.toContain("12345");
    expect(html).toMatch(/<input[^>]*name="libelle"[^>]*value=""/);
  });

  it("au-delà de 50 groupes : les 50 premiers, puis une phrase pour les suivants", () => {
    const t = rendu({ groupes: Array.from({ length: 53 }, (_, i) => groupe(i + 1)) });
    expect(t).toContain("CB Commerce Exemple 50 ");
    expect(t).not.toContain("CB Commerce Exemple 51");
    expect(t).toContain("Les 3 groupes suivants apparaîtront au fur et à mesure.");
    expect(rendu({ groupes: Array.from({ length: 50 }, (_, i) => groupe(i + 1)) })).not.toContain("au fur et à mesure");
  });
});

describe("textePeriode", () => {
  it("plusieurs mois, un seul mois, singulier", () => {
    expect(textePeriode(36, new Date("2024-01-05T10:00:00Z"), new Date("2026-11-20T10:00:00Z"))).toBe(
      "36 opérations, de janvier 2024 à novembre 2026",
    );
    expect(textePeriode(3, new Date("2025-03-01T10:00:00Z"), new Date("2025-03-30T10:00:00Z"))).toBe("3 opérations, en mars 2025");
    expect(textePeriode(1, new Date("2025-03-10T10:00:00Z"), new Date("2025-03-10T10:00:00Z"))).toBe("1 opération, en mars 2025");
  });

  it("élision devant avril, août, octobre", () => {
    expect(textePeriode(2, new Date("2024-10-05T10:00:00Z"), new Date("2025-06-05T10:00:00Z"))).toBe("2 opérations, d'octobre 2024 à juin 2025");
    expect(textePeriode(2, new Date("2024-04-05T10:00:00Z"), new Date("2024-08-05T10:00:00Z"))).toBe("2 opérations, d'avril 2024 à août 2024");
  });

  it("les mois se lisent en heure de Paris", () => {
    // 28 février 23:30 UTC = 1er mars 00:30 à Paris.
    expect(textePeriode(2, new Date("2025-02-28T23:30:00Z"), new Date("2025-03-15T10:00:00Z"))).toBe("2 opérations, en mars 2025");
  });

  it("au-delà de mille, séparateur des milliers", () => {
    expect(espaces(textePeriode(1234, new Date("2024-01-05T10:00:00Z"), new Date("2024-02-05T10:00:00Z")))).toBe(
      "1 234 opérations, de janvier 2024 à février 2024",
    );
  });
});

describe("phraseVirement", () => {
  const p = (jourSortie: string, jourEntree: string): PropositionVirement => ({
    sortieId: "s",
    entreeId: "e",
    montantCentimes: 50000,
    jourSortie,
    jourEntree,
    compteSortie: "Compte A",
    compteEntree: "Compte B",
  });
  const debut = espaces(`${formaterEuros(50000)} sortis de Compte A`);

  it("même mois : le mois et l'année une seule fois", () => {
    expect(espaces(phraseVirement(p("2025-06-03", "2025-06-04")))).toBe(
      `${debut} le 3, entrés sur Compte B le 4 juin 2025 : c'est un virement entre vos comptes ?`,
    );
  });

  it("mois différents, années différentes, premier du mois", () => {
    expect(espaces(phraseVirement(p("2025-06-30", "2025-07-01")))).toBe(
      `${debut} le 30 juin, entrés sur Compte B le 1er juillet 2025 : c'est un virement entre vos comptes ?`,
    );
    expect(espaces(phraseVirement(p("2025-12-31", "2026-01-02")))).toBe(
      `${debut} le 31 décembre 2025, entrés sur Compte B le 2 janvier 2026 : c'est un virement entre vos comptes ?`,
    );
  });
});
