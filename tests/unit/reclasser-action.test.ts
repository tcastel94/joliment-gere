// Tests unitaires des actions de classement de l'écran Comptes. `reclasserOperationAction` : lecture du champ
// « Crédit » du formulaire. « Garder » (valeur vide ou champ absent) laisse `creditId` ABSENT de la cible (le service
// garde le crédit actuel), « Aucun » le met à null, un identifiant le pose ; une valeur invalide est refusée sans
// appeler le service. `classerGroupeAction` : groupe « Sans libellé » (libellé vide) accepté, message « déjà classé ».
// Session, service et cache sont remplacés par des doublures : aucune base n'est utilisée.
import { beforeEach, describe, expect, it, vi } from "vitest";

const reclasserOperation = vi.fn(async () => 1);
const classerGroupe = vi.fn(async (): Promise<number> => 2);
vi.mock("@/lib/auth/cookie", () => ({ exigerSession: async () => ({ utilisateur: { id: "utilisateur-test" } }) }));
vi.mock("@/lib/comptes/regles", () => ({ reclasserOperation, classerGroupe }));
vi.mock("@/lib/comptes/import-ofx", () => ({ importerOfx: vi.fn(), TAILLE_MAX_RELEVE: 5 * 1024 * 1024 }));
vi.mock("@/lib/comptes/virements", () => ({ confirmerVirement: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { classerGroupeAction, reclasserOperationAction } = await import("@/app/(app)/comptes/actions");

const OPERATION = "11111111-1111-4111-8111-111111111111";
const CATEGORIE = "22222222-2222-4222-8222-222222222222";
const CREDIT = "33333333-3333-4333-8333-333333333333";

function formulaire(champs: Record<string, string>): FormData {
  const f = new FormData();
  for (const [cle, valeur] of Object.entries({ operationId: OPERATION, categorieId: CATEGORIE, bienId: "", ...champs })) f.set(cle, valeur);
  return f;
}

beforeEach(() => reclasserOperation.mockClear());

describe("reclasserOperationAction : champ « Crédit »", () => {
  it("« Garder » (vide) ou champ absent : creditId absent de la cible", async () => {
    expect(await reclasserOperationAction(null, formulaire({ creditId: "" }))).toBeNull();
    expect(await reclasserOperationAction(null, formulaire({}))).toBeNull();
    for (const appel of reclasserOperation.mock.calls as unknown as [string, object][]) {
      expect(appel[1]).toEqual({ categorieId: CATEGORIE, bienId: null });
      expect(appel[1]).not.toHaveProperty("creditId");
    }
    expect(reclasserOperation).toHaveBeenCalledTimes(2);
  });

  it("« Aucun » : creditId null ; un crédit : son identifiant", async () => {
    await reclasserOperationAction(null, formulaire({ creditId: "aucun" }));
    await reclasserOperationAction(null, formulaire({ creditId: CREDIT, semblables: "on" }));
    expect(reclasserOperation).toHaveBeenNthCalledWith(1, OPERATION, { categorieId: CATEGORIE, bienId: null, creditId: null }, false, "utilisateur-test");
    expect(reclasserOperation).toHaveBeenNthCalledWith(2, OPERATION, { categorieId: CATEGORIE, bienId: null, creditId: CREDIT }, true, "utilisateur-test");
  });

  it("valeur invalide : message, service non appelé", async () => {
    expect(await reclasserOperationAction(null, formulaire({ creditId: "pas-un-credit" }))).toBe("Le classement n'a pas pu être enregistré.");
    expect(reclasserOperation).not.toHaveBeenCalled();
  });
});

describe("classerGroupeAction : groupe « Sans libellé » et message « déjà classé »", () => {
  const groupe = (champs: Record<string, string>) => {
    const f = new FormData();
    for (const [cle, valeur] of Object.entries({ sens: "sortie", categorieId: CATEGORIE, bienId: "", ...champs })) f.set(cle, valeur);
    return f;
  };
  beforeEach(() => classerGroupe.mockClear());

  it("libellé vide (groupe « Sans libellé ») : transmis au service tel quel", async () => {
    expect(await classerGroupeAction(null, groupe({ libelle: "" }))).toBeNull();
    expect(classerGroupe).toHaveBeenCalledWith({ libelleNormalise: "", sens: "sortie" }, { categorieId: CATEGORIE, bienId: null }, "utilisateur-test");
  });

  it("champ libellé absent : refusé sans appeler le service", async () => {
    expect(await classerGroupeAction(null, groupe({}))).toBe("Le classement n'a pas pu être enregistré.");
    expect(classerGroupe).not.toHaveBeenCalled();
  });

  it("« Ce groupe était déjà classé. » seulement quand le service n'a plus rien trouvé à classer", async () => {
    classerGroupe.mockResolvedValueOnce(0);
    expect(await classerGroupeAction(null, groupe({ libelle: "LOYER EXEMPLE" }))).toBe("Ce groupe était déjà classé.");
    expect(await classerGroupeAction(null, groupe({ libelle: "LOYER EXEMPLE" }))).toBeNull();
  });
});
