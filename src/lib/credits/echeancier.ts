// Échéancier d'un crédit, calculé par le code à partir de sa fiche (spec Bloc 2 §11), en ENTIERS uniquement : aucun
// flottant n'intervient, ni dans les montants (centimes) ni dans le taux (millièmes de pour cent : 1,35 % = 1350).
//
// Conventions :
// - `mensualiteCentimes` est la mensualité HORS assurance ; l'assurance (`assuranceCentimes`, par mois) s'ajoute à
//   chaque ligne, y compris pendant un différé ;
// - intérêts du mois = arrondi au plus proche (demi-centime vers le haut) de `restantDu × tauxPcm / 1 200 000`, calculé
//   en BigInt ;
// - différé `partiel` : capital 0, intérêts payés, restant dû inchangé ; différé `total` : capital 0, intérêts AJOUTÉS
//   au restant dû (la ligne montre 0 d'intérêts payés et un restant dû qui grandit) ;
// - ensuite : capital = mensualité − intérêts ; la dernière échéance solde le restant dû (mensualité ajustée) ;
// - l'échéancier s'arrête quand le restant dû atteint 0 ou après `dureeMois` échéances (un restant éventuel reste
//   affiché sur la dernière ligne) ;
// - une mensualité qui ne couvre pas les intérêts du premier mois d'amortissement est une erreur de saisie.
// Les mois s'écrivent "AAAA-MM" (mois de Paris). Aucun accès à la base : utilisable partout, testé en unitaire.

export type TypeDiffere = "aucun" | "partiel" | "total";

export type FicheCredit = {
  capitalCentimes: number;
  /** Taux annuel en millièmes de pour cent (1,35 % = 1350). */
  tauxPcm: number;
  dureeMois: number;
  /** Mois de la première échéance, "AAAA-MM". */
  debut: string;
  differeMois: number;
  differeType: TypeDiffere;
  /** Mensualité hors assurance. */
  mensualiteCentimes: number;
  /** Assurance, par mois, ajoutée à chaque échéance. */
  assuranceCentimes: number;
};

export type Echeance = {
  mois: string;
  capitalCentimes: number;
  interetsCentimes: number;
  assuranceCentimes: number;
  restantDuCentimes: number;
};

/** Erreur de saisie d'une fiche de crédit : son message, en français, s'affiche tel quel près du formulaire. */
export class ErreurSaisieCredit extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurSaisieCredit";
  }
}

/** Plus grand montant accepté sur une fiche (10 000 000,00 €), bien en dessous de la limite d'une colonne `integer`. */
export const MONTANT_MAX_CENTIMES = 1_000_000_000;
/** Taux maximal : 20 %. */
export const TAUX_MAX_PCM = 20_000;
/** Durée maximale : 40 ans. */
export const DUREE_MAX_MOIS = 480;
/** Plus grand restant dû enregistrable (colonne `integer` de PostgreSQL). */
const ENTIER_MAX_BASE = 2_147_483_647;

const MOIS = /^(\d{4})-(0[1-9]|1[0-2])$/;
// BigInt(…) plutôt que des littéraux `n` : la cible TypeScript du projet est antérieure à ES2020.
const DIVISEUR = BigInt(1_200_000); // 12 mois × 100 (pour cent) × 1000 (millièmes)
const DEUX = BigInt(2);

/** Division entière arrondie au plus proche, demi vers le haut (valeurs positives). */
function diviserArrondi(n: bigint, d: bigint): bigint {
  return (DEUX * n + d) / (DEUX * d);
}

/** Intérêts d'un mois sur un restant dû, en centimes entiers. */
function interetsDuMois(restantDu: number, tauxPcm: number): number {
  return Number(diviserArrondi(BigInt(restantDu) * BigInt(tauxPcm), DIVISEUR));
}

/** "2025-11" décalé de `n` mois ("2025-11", 2 → "2026-01"), en entiers. */
export function decalerMois(mois: string, n: number): string {
  const m = MOIS.exec(mois);
  if (!m) throw new ErreurSaisieCredit("Le début s'écrit AAAA-MM.");
  const rang = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  return `${String(Math.floor(rang / 12)).padStart(4, "0")}-${String((rang % 12) + 1).padStart(2, "0")}`;
}

const entier = (n: number) => Number.isSafeInteger(n);

/** Vérifie la cohérence d'une fiche ; lève une `ErreurSaisieCredit` au premier problème. */
export function verifierFiche(f: FicheCredit): void {
  if (!entier(f.capitalCentimes) || f.capitalCentimes <= 0) throw new ErreurSaisieCredit("Le capital emprunté doit être supérieur à zéro.");
  if (f.capitalCentimes > MONTANT_MAX_CENTIMES) throw new ErreurSaisieCredit("Le capital emprunté est trop grand.");
  if (!entier(f.tauxPcm) || f.tauxPcm < 0 || f.tauxPcm > TAUX_MAX_PCM) throw new ErreurSaisieCredit("Le taux va de 0 à 20 %.");
  if (!entier(f.dureeMois) || f.dureeMois < 1 || f.dureeMois > DUREE_MAX_MOIS) throw new ErreurSaisieCredit("La durée va de 1 à 480 mois.");
  const m = MOIS.exec(f.debut);
  if (!m || Number(m[1]) < 1900) throw new ErreurSaisieCredit("Le début s'écrit AAAA-MM.");
  if (!["aucun", "partiel", "total"].includes(f.differeType)) throw new ErreurSaisieCredit("Choisissez le type de différé.");
  if (!entier(f.differeMois) || f.differeMois < 0) throw new ErreurSaisieCredit("La durée du différé est un nombre de mois.");
  if (f.differeMois >= f.dureeMois) throw new ErreurSaisieCredit("Le différé doit être plus court que la durée du prêt.");
  if (f.differeMois > 0 && f.differeType === "aucun") throw new ErreurSaisieCredit("Choisissez le type de différé, ou indiquez 0 mois.");
  if (f.differeMois === 0 && f.differeType !== "aucun") throw new ErreurSaisieCredit("Indiquez la durée du différé, ou choisissez « Aucun ».");
  if (!entier(f.mensualiteCentimes) || f.mensualiteCentimes <= 0) throw new ErreurSaisieCredit("La mensualité doit être supérieure à zéro.");
  if (f.mensualiteCentimes > MONTANT_MAX_CENTIMES) throw new ErreurSaisieCredit("La mensualité est trop grande.");
  if (!entier(f.assuranceCentimes) || f.assuranceCentimes < 0) throw new ErreurSaisieCredit("L'assurance ne peut pas être négative.");
  if (f.assuranceCentimes > MONTANT_MAX_CENTIMES) throw new ErreurSaisieCredit("L'assurance est trop grande.");
}

/** Échéancier calculé d'une fiche (voir l'en-tête pour les règles). Lève une `ErreurSaisieCredit` si la fiche est incohérente. */
export function calculerEcheancier(f: FicheCredit): Echeance[] {
  verifierFiche(f);
  const lignes: Echeance[] = [];
  let restant = f.capitalCentimes;
  for (let i = 0; i < f.dureeMois && restant > 0; i++) {
    const mois = decalerMois(f.debut, i);
    const interets = interetsDuMois(restant, f.tauxPcm);
    if (i < f.differeMois) {
      if (f.differeType === "total") {
        restant += interets;
        if (restant > ENTIER_MAX_BASE) throw new ErreurSaisieCredit("Ces chiffres donnent un capital restant dû trop grand : vérifiez la fiche.");
        lignes.push({ mois, capitalCentimes: 0, interetsCentimes: 0, assuranceCentimes: f.assuranceCentimes, restantDuCentimes: restant });
      } else {
        lignes.push({ mois, capitalCentimes: 0, interetsCentimes: interets, assuranceCentimes: f.assuranceCentimes, restantDuCentimes: restant });
      }
      continue;
    }
    if (i === f.differeMois && f.mensualiteCentimes <= interets) throw new ErreurSaisieCredit("La mensualité ne couvre pas les intérêts.");
    // Après le premier mois d'amortissement, le restant dû ne fait que baisser : les intérêts aussi.
    const capital = Math.min(f.mensualiteCentimes - interets, restant);
    restant -= capital;
    lignes.push({ mois, capitalCentimes: capital, interetsCentimes: interets, assuranceCentimes: f.assuranceCentimes, restantDuCentimes: restant });
  }
  return lignes;
}

/**
 * Écart entre l'échéancier calculé et le point de repère lu sur l'écran de la banque : restant dû calculé du mois du
 * repère moins restant dû saisi (centimes, signé) ; null si le mois du repère n'est pas dans l'échéancier.
 */
export function ecartAuRepere(e: Echeance[], repere: { centimes: number; mois: string }): number | null {
  const ligne = e.find((l) => l.mois === repere.mois);
  return ligne ? ligne.restantDuCentimes - repere.centimes : null;
}

/**
 * Capital restant dû au mois donné : capital emprunté avant la première échéance, ligne du mois, et après la dernière
 * le restant dû de cette dernière ligne (0 si l'échéancier s'achève à 0 ; sinon le reste, par exemple quelques
 * centimes laissés par une mensualité arrondie vers le bas, reste affiché).
 */
export function restantDuAuMois(e: Echeance[], mois: string, capitalCentimes: number): number {
  const premiere = e[0];
  const derniere = e[e.length - 1];
  if (!premiere || !derniere || mois < premiere.mois) return capitalCentimes;
  if (mois > derniere.mois) return derniere.restantDuCentimes;
  return e.find((l) => l.mois === mois)?.restantDuCentimes ?? 0;
}

export type TotauxEcheancier = {
  interetsPayesCentimes: number;
  interetsRestantsCentimes: number;
  assurancePayeeCentimes: number;
  assuranceRestanteCentimes: number;
};

/** Intérêts et assurance des échéances jusqu'au mois donné compris (« payés ») et des suivantes (« restants »). */
export function totauxEcheancier(e: Echeance[], mois: string): TotauxEcheancier {
  const t: TotauxEcheancier = { interetsPayesCentimes: 0, interetsRestantsCentimes: 0, assurancePayeeCentimes: 0, assuranceRestanteCentimes: 0 };
  for (const l of e) {
    if (l.mois <= mois) {
      t.interetsPayesCentimes += l.interetsCentimes;
      t.assurancePayeeCentimes += l.assuranceCentimes;
    } else {
      t.interetsRestantsCentimes += l.interetsCentimes;
      t.assuranceRestanteCentimes += l.assuranceCentimes;
    }
  }
  return t;
}

/** Taux en millièmes de pour cent écrit en pourcentage français, sans zéros inutiles : 1350 → "1,35", 2000 → "2". */
export function formaterTaux(tauxPcm: number): string {
  const decimales = String(tauxPcm % 1000).padStart(3, "0").replace(/0+$/, "");
  return decimales === "" ? String(Math.floor(tauxPcm / 1000)) : `${Math.floor(tauxPcm / 1000)},${decimales}`;
}
