// Tests unitaires du calcul du prochain lot IMAP (nouveaux mails d'abord, puis historique décroissant).
import { expect, test } from "vitest";
import { prochainLot } from "@/lib/mails/curseur";

test("curseur absent : historique depuis uidSuivant - 1", () => {
  expect(prochainLot(null, { uidValidity: 1, uidSuivant: 1001 }, 50)).toEqual({ mode: "historique", de: 1000, a: 951 });
});

test("uidValidity changé : on repart du haut", () => {
  const c = { uidValidity: 1, uidHaut: 500, uidBas: 10 };
  expect(prochainLot(c, { uidValidity: 2, uidSuivant: 801 }, 50)).toEqual({ mode: "historique", de: 800, a: 751 });
});

test("nouveaux mails avant l'historique", () => {
  const c = { uidValidity: 1, uidHaut: 1000, uidBas: 951 };
  expect(prochainLot(c, { uidValidity: 1, uidSuivant: 1021 }, 50)).toEqual({ mode: "nouveaux", de: 1001, a: 1020 });
});

test("nouveaux : lot plafonné à la taille", () => {
  const c = { uidValidity: 1, uidHaut: 100, uidBas: 50 };
  expect(prochainLot(c, { uidValidity: 1, uidSuivant: 1000 }, 50)).toEqual({ mode: "nouveaux", de: 101, a: 150 });
});

test("rien de nouveau : historique décroissant", () => {
  const c = { uidValidity: 1, uidHaut: 1000, uidBas: 951 };
  expect(prochainLot(c, { uidValidity: 1, uidSuivant: 1001 }, 50)).toEqual({ mode: "historique", de: 950, a: 901 });
});

test("historique : la borne basse ne descend pas sous 1", () => {
  const c = { uidValidity: 1, uidHaut: 1000, uidBas: 20 };
  expect(prochainLot(c, { uidValidity: 1, uidSuivant: 1001 }, 50)).toEqual({ mode: "historique", de: 19, a: 1 });
});

test("uidBas = 1 et rien de nouveau : fini", () => {
  const c = { uidValidity: 1, uidHaut: 1000, uidBas: 1 };
  expect(prochainLot(c, { uidValidity: 1, uidSuivant: 1001 }, 50)).toEqual({ mode: "fini" });
});

test("boîte vide : fini", () => {
  expect(prochainLot(null, { uidValidity: 1, uidSuivant: 1 }, 50)).toEqual({ mode: "fini" });
});
