// Tests unitaires du calcul de l'échéancier d'un crédit (en entiers uniquement), de l'écart au point de repère, du
// capital restant dû d'un mois, des totaux payés / restants et de la lecture du formulaire d'une fiche (taux, montants,
// différé, repère). Prêts fabriqués, aucune donnée réelle.
import { describe, expect, it } from "vitest";
import {
  calculerEcheancier,
  ecartAuRepere,
  ErreurSaisieCredit,
  formaterTaux,
  restantDuAuMois,
  totauxEcheancier,
  type FicheCredit,
} from "@/lib/credits/echeancier";
import { eurosPourSaisie, lireSaisieCredit, parserTaux } from "@/lib/credits/saisie";

/** Prêt fabriqué : 12 000,00 € à 1,200 % sur 12 mois, mensualité 1 006,52 € hors assurance, assurance 5,00 €. */
const PRET: FicheCredit = {
  capitalCentimes: 1_200_000,
  tauxPcm: 1200,
  dureeMois: 12,
  debut: "2025-11",
  differeMois: 0,
  differeType: "aucun",
  mensualiteCentimes: 100_652,
  assuranceCentimes: 500,
};
const somme = (valeurs: number[]) => valeurs.reduce((a, b) => a + b, 0);

describe("calculerEcheancier", () => {
  it("prêt amortissable : 12 échéances, capital remboursé en entier, restant dû final nul", () => {
    const e = calculerEcheancier(PRET);
    expect(e).toHaveLength(12);
    expect(somme(e.map((l) => l.capitalCentimes))).toBe(1_200_000);
    expect(e[0]).toEqual({ mois: "2025-11", capitalCentimes: 99_452, interetsCentimes: 1200, assuranceCentimes: 500, restantDuCentimes: 1_100_548 });
    expect(e[1]!.mois).toBe("2025-12");
    expect(e[2]!.mois).toBe("2026-01");
    expect(e[11]).toMatchObject({ mois: "2026-10", capitalCentimes: 100_543, interetsCentimes: 101, restantDuCentimes: 0 });
    // Chaque ligne est entière et l'assurance s'ajoute à chaque échéance.
    for (const l of e) {
      expect(Number.isInteger(l.capitalCentimes) && Number.isInteger(l.interetsCentimes) && Number.isInteger(l.restantDuCentimes)).toBe(true);
      expect(l.assuranceCentimes).toBe(500);
    }
    // Hors dernière échéance (ajustée), capital + intérêts = mensualité.
    for (const l of e.slice(0, -1)) expect(l.capitalCentimes + l.interetsCentimes).toBe(100_652);
  });

  it("arrondi au plus proche des intérêts (demi-centime vers le haut)", () => {
    // 1 000,00 € à 0,006 % : 100 000 × 6 / 1 200 000 = 0,5 centime → 1 ; à 0,005 % : 0,4166… → 0.
    expect(calculerEcheancier({ ...PRET, capitalCentimes: 100_000, tauxPcm: 6, mensualiteCentimes: 50_000, dureeMois: 2 })[0]!.interetsCentimes).toBe(1);
    expect(calculerEcheancier({ ...PRET, capitalCentimes: 100_000, tauxPcm: 5, mensualiteCentimes: 50_000, dureeMois: 2 })[0]!.interetsCentimes).toBe(0);
  });

  it("différé partiel de 3 mois : 3 lignes à capital nul, intérêts payés, restant dû inchangé", () => {
    const e = calculerEcheancier({ ...PRET, differeMois: 3, differeType: "partiel", dureeMois: 15 });
    expect(e.slice(0, 3).map((l) => l.capitalCentimes)).toEqual([0, 0, 0]);
    expect(e.slice(0, 3).map((l) => l.interetsCentimes)).toEqual([1200, 1200, 1200]);
    expect(e.slice(0, 3).map((l) => l.restantDuCentimes)).toEqual([1_200_000, 1_200_000, 1_200_000]);
    expect(e.slice(0, 3).map((l) => l.assuranceCentimes)).toEqual([500, 500, 500]);
    expect(e[3]).toMatchObject({ mois: "2026-02", capitalCentimes: 99_452, interetsCentimes: 1200 });
    expect(e).toHaveLength(15);
    expect(e[14]!.restantDuCentimes).toBe(0);
  });

  it("différé total de 2 mois : intérêts ajoutés au restant dû, qui dépasse le capital", () => {
    const e = calculerEcheancier({ ...PRET, differeMois: 2, differeType: "total", dureeMois: 14 });
    expect(e[0]).toMatchObject({ capitalCentimes: 0, interetsCentimes: 0, assuranceCentimes: 500, restantDuCentimes: 1_201_200 });
    expect(e[1]).toMatchObject({ capitalCentimes: 0, interetsCentimes: 0, restantDuCentimes: 1_202_401 });
    expect(e[1]!.restantDuCentimes).toBeGreaterThan(PRET.capitalCentimes);
    // Le capital remboursé ensuite couvre le restant dû augmenté.
    expect(somme(e.map((l) => l.capitalCentimes))).toBe(e[1]!.restantDuCentimes - e[e.length - 1]!.restantDuCentimes);
  });

  it("mensualité trop basse : erreur de saisie", () => {
    expect(() => calculerEcheancier({ ...PRET, mensualiteCentimes: 1200 })).toThrow(new ErreurSaisieCredit("La mensualité ne couvre pas les intérêts."));
    expect(() => calculerEcheancier({ ...PRET, mensualiteCentimes: 1000 })).toThrow(ErreurSaisieCredit);
  });

  it("prêt à taux zéro : intérêts nuls, capital = mensualité, dernière échéance ajustée", () => {
    const e = calculerEcheancier({ ...PRET, tauxPcm: 0, capitalCentimes: 1_000_000, mensualiteCentimes: 300_000, dureeMois: 4 });
    expect(e.map((l) => l.interetsCentimes)).toEqual([0, 0, 0, 0]);
    expect(e.map((l) => l.capitalCentimes)).toEqual([300_000, 300_000, 300_000, 100_000]);
    expect(e[3]!.restantDuCentimes).toBe(0);
  });

  it("s'arrête quand le restant dû est nul, ou après la durée en laissant le restant affiché", () => {
    expect(calculerEcheancier({ ...PRET, tauxPcm: 0, capitalCentimes: 600_000, mensualiteCentimes: 300_000, dureeMois: 12 })).toHaveLength(2);
    const court = calculerEcheancier({ ...PRET, tauxPcm: 0, capitalCentimes: 1_000_000, mensualiteCentimes: 300_000, dureeMois: 2 });
    expect(court).toHaveLength(2);
    expect(court[1]!.restantDuCentimes).toBe(400_000);
  });

  it("fiche incohérente : erreurs de saisie en français", () => {
    const refus = (f: Partial<FicheCredit>) => () => calculerEcheancier({ ...PRET, ...f });
    expect(refus({ capitalCentimes: 0 })).toThrow("Le capital emprunté doit être supérieur à zéro.");
    expect(refus({ tauxPcm: 20_001 })).toThrow("Le taux va de 0 à 20 %.");
    expect(refus({ dureeMois: 0 })).toThrow("La durée va de 1 à 480 mois.");
    expect(refus({ dureeMois: 481 })).toThrow("La durée va de 1 à 480 mois.");
    expect(refus({ differeMois: 12, differeType: "partiel" })).toThrow("Le différé doit être plus court que la durée du prêt.");
    expect(refus({ differeMois: 2, differeType: "aucun" })).toThrow("Choisissez le type de différé, ou indiquez 0 mois.");
    expect(refus({ differeMois: 0, differeType: "total" })).toThrow("Indiquez la durée du différé, ou choisissez « Aucun ».");
    expect(refus({ mensualiteCentimes: 0 })).toThrow("La mensualité doit être supérieure à zéro.");
    expect(refus({ assuranceCentimes: -1 })).toThrow("L'assurance ne peut pas être négative.");
    expect(refus({ debut: "2025-13" })).toThrow("Le début s'écrit AAAA-MM.");
  });
});

describe("ecartAuRepere", () => {
  const e = calculerEcheancier(PRET);
  it("0 sur un point de l'échéancier ; signe : calculé moins saisi", () => {
    expect(ecartAuRepere(e, { centimes: 1_100_548, mois: "2025-11" })).toBe(0);
    expect(ecartAuRepere(e, { centimes: 1_099_308, mois: "2025-11" })).toBe(1240);
    expect(ecartAuRepere(e, { centimes: 1_101_000, mois: "2025-11" })).toBe(-452);
  });
  it("null hors période", () => {
    expect(ecartAuRepere(e, { centimes: 1_200_000, mois: "2025-10" })).toBeNull();
    expect(ecartAuRepere(e, { centimes: 0, mois: "2026-11" })).toBeNull();
  });
});

describe("restantDuAuMois et totauxEcheancier", () => {
  const e = calculerEcheancier(PRET);
  it("restant dû : capital avant le début, ligne du mois, 0 après la fin", () => {
    expect(restantDuAuMois(e, "2025-10", PRET.capitalCentimes)).toBe(1_200_000);
    expect(restantDuAuMois(e, "2025-11", PRET.capitalCentimes)).toBe(1_100_548);
    expect(restantDuAuMois(e, "2030-01", PRET.capitalCentimes)).toBe(0);
  });
  it("mensualité arrondie vers le bas : le reste de la dernière ligne reste affiché après la fin", () => {
    // 200 000,00 € à 1,35 % sur 240 mois : l'annuité exacte est 951,3555 €, la banque affiche 951,35 €.
    const fiche: FicheCredit = { ...PRET, capitalCentimes: 20_000_000, tauxPcm: 1350, dureeMois: 240, debut: "2025-01", mensualiteCentimes: 95_135 };
    const lignes = calculerEcheancier(fiche);
    expect(lignes).toHaveLength(240);
    expect(lignes[239]).toMatchObject({ mois: "2044-12", restantDuCentimes: 156 });
    expect(restantDuAuMois(lignes, "2045-01", fiche.capitalCentimes)).toBe(156);
    expect(restantDuAuMois(lignes, "2044-12", fiche.capitalCentimes)).toBe(156);
  });

  it("payé jusqu'au mois compris, reste après", () => {
    const t = totauxEcheancier(e, "2025-12");
    expect(t.interetsPayesCentimes).toBe(1200 + 1101);
    expect(t.assurancePayeeCentimes).toBe(1000);
    expect(t.interetsPayesCentimes + t.interetsRestantsCentimes).toBe(somme(e.map((l) => l.interetsCentimes)));
    expect(t.assuranceRestanteCentimes).toBe(5000);
  });
});

describe("lecture du formulaire", () => {
  it("taux en pourcentage converti sans flottant", () => {
    expect(parserTaux("1,35")).toBe(1350);
    expect(parserTaux("1.2")).toBe(1200);
    expect(parserTaux(" 3,125 % ")).toBe(3125);
    expect(parserTaux("0")).toBe(0);
    expect(parserTaux("20")).toBe(20_000);
    expect(() => parserTaux("1,3555")).toThrow("Le taux s'écrit avec 3 chiffres après la virgule au plus (ex. 1,35).");
    expect(() => parserTaux("20,001")).toThrow("Le taux va de 0 à 20 %.");
    expect(() => parserTaux("-1")).toThrow(ErreurSaisieCredit);
    expect(() => parserTaux("abc")).toThrow(ErreurSaisieCredit);
    expect(formaterTaux(1350)).toBe("1,35");
    expect(formaterTaux(3125)).toBe("3,125");
    expect(formaterTaux(2000)).toBe("2");
    expect(formaterTaux(0)).toBe("0");
  });

  it("montant pour un champ de saisie", () => {
    expect(eurosPourSaisie(100_652)).toBe("1006,52");
    expect(eurosPourSaisie(5)).toBe("0,05");
  });

  const champs: Record<string, string> = {
    libelle: "Prêt Exemple",
    banque: "Banque Exemple",
    bienId: "",
    capital: "12 000,00",
    taux: "1,2",
    dureeMois: "12",
    debut: "2025-11",
    differeType: "aucun",
    differeMois: "0",
    mensualite: "1 006,52",
    assurance: "5",
    repereCrd: "",
    repereJour: "",
  };
  const lire = (modifs: Record<string, string> = {}) => lireSaisieCredit((c) => ({ ...champs, ...modifs })[c] ?? "");

  it("saisie complète", () => {
    expect(lire()).toEqual({
      libelle: "Prêt Exemple",
      banque: "Banque Exemple",
      bienId: null,
      ...PRET,
      repere: null,
    });
    expect(lire({ repereCrd: "11 005,48", repereJour: "2025-11-10" }).repere).toEqual({ centimes: 1_100_548, jour: "2025-11-10" });
    expect(lire({ differeMois: "", assurance: "" })).toMatchObject({ differeMois: 0, assuranceCentimes: 0 });
  });

  it("refus en français", () => {
    expect(() => lire({ libelle: "" })).toThrow("Le nom du crédit fait de 1 à 80 caractères.");
    expect(() => lire({ libelle: "x".repeat(81) })).toThrow("Le nom du crédit fait de 1 à 80 caractères.");
    expect(() => lire({ banque: "x".repeat(61) })).toThrow("Le nom de la banque fait au plus 60 caractères.");
    expect(() => lire({ bienId: "pas-un-id" })).toThrow("Ce bien n'existe pas.");
    expect(() => lire({ capital: "douze" })).toThrow("Le capital emprunté n'est pas un montant valide.");
    expect(() => lire({ capital: "-5" })).toThrow("Le capital emprunté doit être supérieur à zéro.");
    expect(() => lire({ capital: "30 000 000" })).toThrow("Le capital emprunté est trop grand.");
    expect(() => lire({ dureeMois: "1,5" })).toThrow("La durée va de 1 à 480 mois.");
    expect(() => lire({ debut: "11/2025" })).toThrow("Le début s'écrit AAAA-MM.");
    expect(() => lire({ differeType: "autre" })).toThrow("Choisissez le type de différé.");
    expect(() => lire({ repereCrd: "100" })).toThrow("Indiquez le capital restant dû et sa date, ou aucun des deux.");
    expect(() => lire({ repereJour: "2025-11-10" })).toThrow("Indiquez le capital restant dû et sa date, ou aucun des deux.");
    expect(() => lire({ repereCrd: "100", repereJour: "2025-02-30" })).toThrow("La date du point de repère n'est pas valide.");
    expect(() => lire({ mensualite: "10" })).toThrow("La mensualité ne couvre pas les intérêts.");
  });
});
