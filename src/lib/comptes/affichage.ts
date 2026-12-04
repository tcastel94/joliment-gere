// Éléments d'affichage partagés par les écrans des comptes (Comptes, À classer, Année par année) : la liste des trois
// vues (identifiant et libellé des onglets), l'écriture d'un montant signé et le libellé du solde des comptes. Sans
// accès à la base, utilisable côté serveur comme côté client.
import type { Vue } from "@/lib/comptes/totaux";
import { formaterDateParis } from "@/lib/dates";
import { formaterEuros } from "@/lib/montants";

export type TypeVue = Vue["type"];

/** Les trois vues des comptes, dans l'ordre des onglets. */
export const VUES: readonly { id: TypeVue; libelle: string }[] = [
  { id: "foyer", libelle: "Tout le foyer" },
  { id: "maison", libelle: "La maison" },
  { id: "locatif", libelle: "Le locatif" },
];

/** Vue lue dans l'adresse ; toute autre valeur donne la vue foyer. */
export const lireVue = (valeur: unknown): TypeVue => VUES.find((v) => v.id === valeur)?.id ?? "foyer";

/** Montant signé, avec un vrai signe moins : « + 1 234,00 € », « − 56,00 € » ; zéro sans signe : « 0,00 € ». */
export function montantSigne(centimes: number): string {
  if (centimes === 0) return formaterEuros(0);
  return `${centimes < 0 ? "−" : "+"} ${formaterEuros(Math.abs(centimes))}`;
}

/**
 * Libellé du solde des comptes (écran Comptes, vue foyer) : « Solde des comptes au JJ/MM/AAAA » quand tous les soldes
 * sont du même jour de Paris, sinon « Solde des comptes entre le JJ/MM/AAAA et le JJ/MM/AAAA » (plus ancien, plus
 * récent) : on ne fait jamais passer pour un solde à une date une somme de soldes de dates différentes.
 */
export function libelleSolde({ du, au }: { du: Date; au: Date }): string {
  const [premier, dernier] = [formaterDateParis(du), formaterDateParis(au)];
  return premier === dernier ? `Solde des comptes au ${premier}` : `Solde des comptes entre le ${premier} et le ${dernier}`;
}
