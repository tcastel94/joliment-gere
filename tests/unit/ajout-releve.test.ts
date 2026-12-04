// Compte rendu d'un relevé importé (bouton « Ajouter un relevé ») : compte auquel le fichier a été rattaché, période
// couverte en dates de Paris (« du JJ/MM/AAAA au JJ/MM/AAAA »), compteurs, et phrase du contrôle des soldes, dont le
// cas d'un solde seulement disponible, dit en mots simples. L'action serveur est remplacée par une fonction vide.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { IssueImport } from "@/lib/comptes/import-ofx";

vi.mock("@/app/(app)/comptes/actions", () => ({ importerReleveAction: async () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const { QuestionCompte, texteImporte } = await import("@/app/(app)/comptes/ajout-releve");

type Importe = Extract<IssueImport, { etat: "importe" }>;
const base: Importe = {
  etat: "importe",
  compte: "Compte joint",
  debut: "2024-03-01",
  fin: "2024-03-31",
  ajoutees: 6,
  dejaConnues: 0,
  ecartees: 0,
  aClasser: 6,
  controle: "premier_import",
  typeSolde: "comptable",
};

describe("compte rendu d'un relevé importé", () => {
  test("nomme le compte et la période, puis les compteurs et le contrôle", () => {
    expect(texteImporte(base)).toBe(
      "Compte « Compte joint », relevé du 01/03/2024 au 31/03/2024 : 6 opérations ajoutées, 0 déjà connue, 6 à classer. " +
        "Premier relevé de ce compte : solde enregistré.",
    );
  });

  test("opérations déjà dans le classeur", () => {
    expect(texteImporte({ ...base, ecartees: 3, controle: "ok" })).toContain("0 déjà connue, 3 déjà dans le classeur, 6 à classer. Solde vérifié.");
  });

  test("solde seulement disponible : non vérifié, dit simplement", () => {
    expect(texteImporte({ ...base, controle: "non_controle", typeSolde: "disponible" })).toContain(
      "Solde non vérifié : cette banque ne donne que le solde disponible, qui peut différer du solde réel.",
    );
  });

  test("relevé sans solde : non vérifié", () => {
    expect(texteImporte({ ...base, controle: "non_controle", typeSolde: null })).toContain("Solde non vérifié : le relevé n'indique pas de solde.");
  });

  test("écart accepté", () => {
    expect(texteImporte({ ...base, controle: "ecart_accepte" })).toContain("Importé avec un écart de solde signalé.");
  });
});

describe("question « À quel compte appartient ce relevé ? » (revue finale I-3)", () => {
  const AVERTISSEMENT =
    "Ce relevé contient des opérations d'avant 2024 : s'il s'agit d'un compte du classeur, choisissez-le ci-dessus, " +
    "sinon ces mois seraient comptés deux fois.";
  const question = (avantBascule: boolean, comptes: { id: string; libelle: string; banque: string; classeur: boolean }[]) =>
    renderToStaticMarkup(
      createElement(QuestionCompte, { finNumero: "1234", avantBascule, comptes, onSubmit: () => undefined, onAnnuler: () => undefined }),
    ).replace(/&#x27;|&apos;/g, "'");
  const classeur = { id: "c1", libelle: "Compte du classeur", banque: "Banque Exemple", classeur: true };
  const autre = { id: "c2", libelle: "Autre compte", banque: "Banque Exemple", classeur: false };

  test("fichier d'avant 2024 et compte du classeur encore sans numéro : une phrase d'avertissement avant « Nouveau compte »", () => {
    const html = question(true, [classeur, autre]);
    expect(html).toContain(AVERTISSEMENT);
    expect(html.indexOf(AVERTISSEMENT)).toBeLessThan(html.indexOf("Nouveau compte"));
    expect(html.indexOf("Compte du classeur")).toBeLessThan(html.indexOf(AVERTISSEMENT));
  });

  test("pas d'avertissement sans opération d'avant 2024, ni sans compte du classeur à rattacher", () => {
    expect(question(false, [classeur])).not.toContain("avant 2024");
    expect(question(true, [autre])).not.toContain("avant 2024");
  });
});
