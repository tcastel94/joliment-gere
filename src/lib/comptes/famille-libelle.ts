// Famille d'un libellé bancaire, d'après ses premiers mots : paiement par carte, prélèvement, ou « autre ».
//
// Sert d'aiguillage au classement automatique (conception du 13/12/2026) : seuls les libellés de paiements par carte
// et de prélèvements peuvent être envoyés à Claude ; les virements, les chèques et tout le reste portent des noms de
// personnes et restent classés par l'IA locale.
//
// LISTE BLANCHE, pas liste noire : un libellé n'est « carte » ou « prélèvement » que s'il COMMENCE par un mot bancaire
// connu. Toute forme inconnue est « autre » et ne sort pas du réseau local (le principe d'un pare-feu « tout fermé
// sauf »). Ajouter un préfixe ici élargit ce qui sort : ne le faire que pour une forme vue dans les relevés, jamais
// pour un mot qui peut précéder un nom de personne (« VIR », « CHEQUE », « PAIEMENT » seul…).
//
// S'applique au libellé NORMALISÉ (majuscules, sans accents ni chiffres : voir src/lib/comptes/libelle.ts).

export type FamilleLibelle = "carte" | "prelevement" | "autre";

/** Débuts de libellé d'un paiement par carte (mots entiers, en tête). */
const CARTE = /^(?:CARTE|CB|PAIEMENT CB|PAIEMENT CARTE|PAIEMENT PAR CARTE|ACHAT CB|ACHAT CARTE|FACTURE CARTE)(?: |$)/;
/** Débuts de libellé d'un prélèvement (mots entiers, en tête). */
const PRELEVEMENT = /^(?:PRLV|PRELEVEMENT|PRELEVT)(?: |$)/;

/** Famille du libellé normalisé ; « autre » pour tout ce qui n'est pas reconnu. */
export function familleLibelle(libelleNormalise: string): FamilleLibelle {
  if (CARTE.test(libelleNormalise)) return "carte";
  if (PRELEVEMENT.test(libelleNormalise)) return "prelevement";
  return "autre";
}

/** Vrai si ce libellé peut être envoyé à Claude : paiement par carte ou prélèvement, rien d'autre. */
export function peutSortir(libelleNormalise: string): boolean {
  return familleLibelle(libelleNormalise) !== "autre";
}
