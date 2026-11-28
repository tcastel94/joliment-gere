// Montants en centimes (entiers) : analyse d'une saisie en euros et formatage fr-FR.
// Jamais de flottant pour l'argent : la conversion se fait sur les parties entière et décimale de la chaîne.

/** Erreur levée quand une saisie ne représente pas un montant valide. */
export class ErreurMontant extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurMontant";
  }
}

// Un seul € facultatif (avant ou après), signe, entier (avec groupes de 3 chiffres séparés par un espace, ou sans séparateur), décimales 1 à 2 chiffres.
const MOTIF = /^(?!€.*€)(?:€ ?)?(-?)(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d{1,2}))?(?: ?€)?$/;

/** Convertit une saisie ("1 234,56 €", "-12,5", "1234.56") en centimes entiers. */
export function parserEuros(texte: string): number {
  const nettoye = texte
    .replace(/[\u00A0\u202F\s]+/g, " ") // espaces normaux, insécables, fines
    .replace(/\u2212/g, "-") // vrai signe moins typographique
    .trim();
  const m = MOTIF.exec(nettoye);
  if (!m) throw new ErreurMontant(`Montant invalide : « ${texte} »`);
  const [, signe, entier, decimales = ""] = m;
  const euros = Number(entier!.replace(/ /g, ""));
  const centimes = Number(decimales.padEnd(2, "0"));
  const total = euros * 100 + centimes;
  if (!Number.isSafeInteger(total)) throw new ErreurMontant(`Montant trop grand : « ${texte} »`);
  return signe === "-" && total !== 0 ? -total : total;
}

const formateur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

/** Formate des centimes entiers en euros français (ex. "1 234,56 €"). */
export function formaterEuros(centimes: number): string {
  if (!Number.isSafeInteger(centimes)) {
    throw new ErreurMontant(`Les centimes doivent être un entier : ${centimes}`);
  }
  // `+ 0` normalise -0 en 0 pour éviter « -0,00 € ».
  return formateur.format(centimes / 100 + 0);
}
