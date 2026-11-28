// Tests de la garde des chiffres : tout nombre d'une réponse de l'IA (montant, date, pourcentage, entier) doit figurer,
// avec la même VALEUR, dans un des fragments cités. Comparaison par valeur, jamais par morceaux de chiffres.
import { expect, test } from "vitest";
import { chiffresNonJustifies, numerosCites } from "@/lib/assistant/garde-chiffres";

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
  expect(chiffresNonJustifies("Taxe foncière : 1.234,56 EUR.", ["Montant dû 1 234,56 €"])).toEqual([]);
  expect(chiffresNonJustifies("Taxe foncière : 1 234,57 €.", ["Montant dû 1234,56 euros"])).toEqual(["1 234,57"]);
});

test("montants comparés par valeur, jamais par morceaux de chiffres", () => {
  expect(chiffresNonJustifies("Il reste 20 €.", ["Facture : 84,20 €"])).toEqual(["20"]);
  expect(chiffresNonJustifies("Il reste 50 €.", ["Facture : 12,50 €"])).toEqual(["50"]);
  expect(chiffresNonJustifies("Référence 56.", ["Montant 1 234,56 €"])).toEqual(["56"]);
  expect(chiffresNonJustifies("Référence 234.", ["Montant 1 234,56 €"])).toEqual(["234"]);
  expect(chiffresNonJustifies("Montant 1 684 €.", ["Montant 16,84 €"])).toEqual(["1 684"]);
  expect(chiffresNonJustifies("Montant 5 €.", ["Montant 50 €"])).toEqual(["5"]);
  expect(chiffresNonJustifies("Montant 84,2 €.", ["Montant 84,20 €"])).toEqual([]);
  expect(chiffresNonJustifies("Montant 84.20.", ["Montant 84,20 €"])).toEqual([]);
  expect(chiffresNonJustifies("Montant 84 €.", ["Montant 84,00 €"])).toEqual([]);
});

test("dates comparées comme (année, mois, jour), écrites en chiffres ou en lettres", () => {
  expect(chiffresNonJustifies("Échéance le 12/03/2026.", ["à payer avant le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Échéance le 13/03/2026.", ["à payer avant le 12/03/2026"])).toEqual(["13/03/2026"]);
  expect(chiffresNonJustifies("Échéance le 12 mars 2026.", ["à payer avant le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Échéance le 12 avril 2026.", ["à payer avant le 12/03/2026"])).toEqual(["12 avril 2026"]);
  expect(chiffresNonJustifies("Échéance le 1er avril 2026.", ["échéance : 2026-04-01"])).toEqual([]);
  expect(chiffresNonJustifies("Échéance le 01-04-2026.", ["échéance : 1er avril 2026"])).toEqual([]);
  expect(chiffresNonJustifies("Échéance le 12 mars.", ["à payer avant le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Facture de mars 2026.", ["émise le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Facture de mai 2026.", ["émise le 12/03/2026"])).toEqual(["mai 2026"]);
});

test("une année seule n'est acceptée que si elle figure comme année dans un fragment", () => {
  expect(chiffresNonJustifies("Contrat signé en 2026.", ["signé le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Contrat signé en 2025.", ["signé le 12/03/2026"])).toEqual(["2025"]);
  expect(chiffresNonJustifies("Contrat signé en 2026.", ["montant 20,26 €"])).toEqual(["2026"]);
});

test("pourcentages comparés par valeur", () => {
  expect(chiffresNonJustifies("Hausse de 3,5 %.", ["hausse de 3,50 %"])).toEqual([]);
  expect(chiffresNonJustifies("Hausse de 5 %.", ["hausse de 3,50 %"])).toEqual(["5"]);
});

test("entiers : chaîne de chiffres normalisée, chiffres isolés compris", () => {
  expect(chiffresNonJustifies("Le contrat 4521 date du 12 mars 2026.", ["contrat n° 4521 signé le 12/03/2026"])).toEqual([]);
  expect(chiffresNonJustifies("Le contrat 4522.", ["contrat n° 4521"])).toEqual(["4522"]);
  expect(chiffresNonJustifies("Il y a 3 factures.", ["deux factures"])).toEqual(["3"]);
  expect(chiffresNonJustifies("Il y a 3 factures.", ["3 factures en attente"])).toEqual([]);
});

test("les marqueurs de citation, sous toutes leurs formes, ne sont pas des chiffres affirmés", () => {
  expect(chiffresNonJustifies("Voir [1] et [12].", ["rien"])).toEqual([]);
  expect(chiffresNonJustifies("selon [1, 2]", ["a", "b"])).toEqual([]);
  expect(chiffresNonJustifies("selon [1-3] et [2;4]", ["a"])).toEqual([]);
});

test("numerosCites : toutes les formes de marqueurs, plages comprises", () => {
  expect(numerosCites("selon [1, 2] et [4-6], puis [3]")).toEqual([1, 2, 3, 4, 5, 6]);
  expect(numerosCites("aucune citation")).toEqual([]);
  // Plage inversée ou démesurée : seules les bornes sont gardées (et seront hors de 1..n).
  expect(numerosCites("[9-2]")).toEqual([2, 9]);
  expect(numerosCites("[1-100000]")).toEqual([1, 100000]);
});

test("un nombre n'est justifié que par un fragment cité : la liste vide n'en justifie aucun", () => {
  expect(chiffresNonJustifies("Montant 84,20 €.", [])).toEqual(["84,20"]);
});

test("chaque nombre non justifié n'apparaît qu'une fois", () => {
  expect(chiffresNonJustifies("99,00 puis encore 99,00.", ["x"])).toEqual(["99,00"]);
});

test("références collées à des lettres : le mot entier est comparé exactement", () => {
  expect(chiffresNonJustifies("Facture FA12346.", ["Facture FA12345"])).toEqual(["FA12346"]);
  expect(chiffresNonJustifies("Facture FA12345.", ["facture fa12345 du mois"])).toEqual([]);
  expect(chiffresNonJustifies("Appartement F2.", ["Appartement F3"])).toEqual(["F2"]);
  expect(chiffresNonJustifies("Appartement F2.", ["Appartement F2"])).toEqual([]);
  expect(chiffresNonJustifies("Rendez-vous à 12h30.", ["rendez-vous à 12h45"])).toEqual(["12h30"]);
});

test("IBAN : forme collée et forme espacée sont vérifiées", () => {
  const iban = "IBAN FR76 3000 6000 0112 3456 7890 189";
  expect(chiffresNonJustifies("Votre IBAN : FR76 3000 6000 0112 3456 7890 189.", [iban])).toEqual([]);
  expect(chiffresNonJustifies("Votre IBAN : FR76 3000 6000 0112 3456 7890 188.", [iban])).toEqual(["188"]);
  expect(chiffresNonJustifies("Votre IBAN : FR77 3000 6000 0112 3456 7890 189.", [iban])).toEqual(["FR77"]);
  const colle = "IBAN FR7630006000011234567890189";
  expect(chiffresNonJustifies("IBAN FR7630006000011234567890189.", [colle])).toEqual([]);
  expect(chiffresNonJustifies("IBAN FR7630006000011234567890188.", [colle])).toEqual(["FR7630006000011234567890188"]);
});

test("le signe d'un montant compte", () => {
  expect(chiffresNonJustifies("Solde : -84,20 €.", ["solde 84,20 €"])).toEqual(["-84,20"]);
  expect(chiffresNonJustifies("Solde : −84,20 €.", ["solde 84,20 €"])).toEqual(["−84,20"]);
  expect(chiffresNonJustifies("Solde : 84,20 €.", ["solde -84,20 €"])).toEqual(["84,20"]);
  expect(chiffresNonJustifies("Solde : -84,20 €.", ["solde − 84,20 €"])).toEqual([]);
  // Un tiret entre deux nombres reste une plage, pas un signe.
  expect(chiffresNonJustifies("Pages 10-12.", ["pages 10 à 12"])).toEqual([]);
});

test("multiplicateur k€ / k EUR", () => {
  expect(chiffresNonJustifies("Budget 85 k€.", ["budget de 85 000 €"])).toEqual([]);
  expect(chiffresNonJustifies("Budget 85 000 €.", ["budget de 85k€"])).toEqual([]);
  expect(chiffresNonJustifies("Budget 1,5 k EUR.", ["budget de 1 500 euros"])).toEqual([]);
  expect(chiffresNonJustifies("Budget 85 €.", ["budget de 85 k€"])).toEqual(["85"]);
  expect(chiffresNonJustifies("Budget 85 k€.", ["budget de 85 €"])).toEqual(["85"]);
});
