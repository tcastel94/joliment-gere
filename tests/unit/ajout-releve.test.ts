// Compte rendu d'un relevé importé (bouton « Ajouter un relevé ») : compte auquel le fichier a été rattaché, période
// couverte en dates de Paris (« du JJ/MM/AAAA au JJ/MM/AAAA »), compteurs, et phrase du contrôle des soldes, dont le
// cas d'un solde seulement disponible, dit en mots simples. L'action serveur est remplacée par une fonction vide.
import { describe, expect, test, vi } from "vitest";
import type { IssueImport } from "@/lib/comptes/import-ofx";

vi.mock("@/app/(app)/comptes/actions", () => ({ importerReleveAction: async () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const { texteImporte } = await import("@/app/(app)/comptes/ajout-releve");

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
