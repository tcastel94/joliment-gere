// Tests de l'aiguillage par famille de libellé : seuls un paiement par carte et un prélèvement sont reconnus (liste
// blanche) ; un virement, un chèque, un retrait ou une forme inconnue sont « autre » et ne sortent jamais du réseau.
import { expect, test } from "vitest";
import { familleLibelle, peutSortir } from "@/lib/comptes/famille-libelle";
import { normaliserLibelle } from "@/lib/comptes/libelle";

test.each([
  "CARTE X SUPERMARCHE EXEMPLE",
  "CARTE",
  "CB COMMERCE EXEMPLE",
  "PAIEMENT CB COMMERCE EXEMPLE",
  "PAIEMENT PAR CARTE X COMMERCE",
  "PAIEMENT CARTE COMMERCE",
  "ACHAT CB COMMERCE",
  "ACHAT CARTE COMMERCE",
  "FACTURE CARTE COMMERCE",
])("carte : %s", (l) => {
  expect(familleLibelle(l)).toBe("carte");
  expect(peutSortir(l)).toBe(true);
});

test.each(["PRLV SEPA ENERGIE EXEMPLE", "PRLV ENERGIE", "PRELEVEMENT ENERGIE", "PRELEVEMENT EUROPEEN ENERGIE", "PRELEVT ENERGIE"])(
  "prélèvement : %s",
  (l) => {
    expect(familleLibelle(l)).toBe("prelevement");
    expect(peutSortir(l)).toBe(true);
  },
);

test.each([
  "VIR SEPA M EXEMPLE",
  "VIREMENT DE MME EXEMPLE",
  "VIR CARTE EXEMPLE", // un virement reste un virement, quel que soit le mot qui suit
  "VIR INST PRLV EXEMPLE",
  "CHEQUE",
  "REMISE CHEQUES",
  "RETRAIT DAB CARTE X",
  "CARTEX COMMERCE", // le mot doit être entier
  "CBX",
  "PRLVX",
  "PAIEMENT EXEMPLE", // « paiement » seul ne dit pas que c'est une carte
  "ACHAT EXEMPLE",
  "M EXEMPLE CARTE",
  "",
])("autre (reste sur le réseau local) : « %s »", (l) => {
  expect(familleLibelle(l)).toBe("autre");
  expect(peutSortir(l)).toBe(false);
});

test("s'applique au libellé normalisé d'un libellé bancaire réel", () => {
  expect(familleLibelle(normaliserLibelle("Carte X1234 12/03 Supermarché Exemple"))).toBe("carte");
  expect(familleLibelle(normaliserLibelle("Prlv Sepa Énergie Exemple 0012345"))).toBe("prelevement");
  expect(familleLibelle(normaliserLibelle("Vir Sepa M. Exemple"))).toBe("autre");
});
