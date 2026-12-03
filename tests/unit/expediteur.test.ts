// Tests unitaires de l'affichage d'un expéditeur : nom, adresse et initiale.
import { expect, test } from "vitest";
import { adresseExpediteur, initiale, nomExpediteur } from "@/lib/mails/expediteur";

test("nom entre guillemets et adresse entre chevrons", () => {
  expect(nomExpediteur('"Syndic Durand" <syndic@exemple.test>')).toBe("Syndic Durand");
  expect(adresseExpediteur('"Syndic Durand" <syndic@exemple.test>')).toBe("syndic@exemple.test");
});
test("adresse seule : le nom est l'adresse", () => {
  expect(nomExpediteur("<facture@exemple.test>")).toBe("facture@exemple.test");
  expect(nomExpediteur("facture@exemple.test")).toBe("facture@exemple.test");
  expect(adresseExpediteur("facture@exemple.test")).toBe("facture@exemple.test");
});
test("en-tête vide", () => {
  expect(nomExpediteur("")).toBe("(expéditeur inconnu)");
  expect(adresseExpediteur("")).toBe("");
  expect(adresseExpediteur("Inconnu")).toBe("");
});
test("initiale : première lettre ou chiffre, en majuscule", () => {
  expect(initiale("élise")).toBe("É");
  expect(initiale("« 3 Suisses »")).toBe("3");
  expect(initiale("(expéditeur inconnu)")).toBe("E");
  expect(initiale("…")).toBe("?");
});
