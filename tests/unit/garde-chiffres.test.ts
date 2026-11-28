// Tests de la garde des chiffres : tout nombre d'une réponse de l'IA doit figurer dans un des fragments cités.
import { expect, test } from "vitest";
import { chiffresNonJustifies } from "@/lib/assistant/garde-chiffres";

test("un montant présent dans un fragment cité est justifié", () => {
  expect(chiffresNonJustifies("La facture de mars indique 84,20 € [1].", ["Facture EDF mars : montant 84,20 €"])).toEqual([]);
});

test("un total absent des fragments est signalé", () => {
  expect(
    chiffresNonJustifies("Le total 168,40 € [1][2].", ["Facture de mars : 84,20 €", "Facture d'avril : 84,20 €"]),
  ).toEqual(["168,40"]);
});

test("les séparateurs de milliers sont ignorés dans la comparaison", () => {
  expect(chiffresNonJustifies("Taxe foncière : 1 234,56 €.", ["Montant dû 1234,56 euros"])).toEqual([]);
  expect(chiffresNonJustifies("Taxe foncière : 1234,56 €.", ["Montant dû 1 234,56 euros"])).toEqual([]);
  expect(chiffresNonJustifies("Taxe foncière : 1 234,57 €.", ["Montant dû 1234,56 euros"])).toEqual(["1 234,57"]);
});

test("une date jj/mm/aaaa est vérifiée comme un tout", () => {
  expect(chiffresNonJustifies("Échéance le 12/03/2026.", ["à payer avant le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Échéance le 13/03/2026.", ["à payer avant le 12/03/2026"])).toEqual(["13/03/2026"]);
});

test("les numéros de citation et les chiffres isolés sont ignorés", () => {
  expect(chiffresNonJustifies("Voir [1] et [12] : il y a 3 factures.", ["rien"])).toEqual([]);
});

test("les entiers d'au moins deux chiffres sont vérifiés ; une date écrite en lettres est acceptée", () => {
  expect(chiffresNonJustifies("Le contrat 4521 date du 12 mars 2026.", ["contrat n° 4521 signé le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Le contrat 4522.", ["contrat n° 4521"])).toEqual(["4522"]);
});

test("un nombre n'est justifié que par un fragment cité : la liste vide n'en justifie aucun", () => {
  expect(chiffresNonJustifies("Montant 84,20 €.", [])).toEqual(["84,20"]);
});

test("chaque nombre non justifié n'apparaît qu'une fois", () => {
  expect(chiffresNonJustifies("99,00 puis encore 99,00.", ["x"])).toEqual(["99,00"]);
});
