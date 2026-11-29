// Tests unitaires du calcul du prochain lot IMAP (nouveaux mails d'abord, puis historique décroissant).
import { expect, test } from "vitest";
import { curseurApres, prochainLot } from "@/lib/mails/curseur";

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

test("curseurApres : première relève", () => {
  expect(curseurApres(null, { mode: "historique", de: 1000, a: 951 }, 7, 1000)).toEqual({
    uidValidity: 7, uidHaut: 1000, uidBas: 951, totalBoite: 1000,
  });
});

test("curseurApres : UIDVALIDITY changé, on repart de zéro", () => {
  const c = { uidValidity: 1, uidHaut: 500, uidBas: 10, totalBoite: 500 };
  expect(curseurApres(c, { mode: "historique", de: 800, a: 751 }, 2, 800)).toEqual({
    uidValidity: 2, uidHaut: 800, uidBas: 751, totalBoite: 800,
  });
});

test("curseurApres : nouveaux relève uidHaut, historique abaisse uidBas", () => {
  const c = { uidValidity: 1, uidHaut: 1000, uidBas: 951, totalBoite: 1000 };
  expect(curseurApres(c, { mode: "nouveaux", de: 1001, a: 1020 }, 1, 1020)).toEqual({
    uidValidity: 1, uidHaut: 1020, uidBas: 951, totalBoite: 1020,
  });
  expect(curseurApres(c, { mode: "historique", de: 950, a: 901 }, 1, 1000)).toEqual({
    uidValidity: 1, uidHaut: 1000, uidBas: 901, totalBoite: 1000,
  });
});
