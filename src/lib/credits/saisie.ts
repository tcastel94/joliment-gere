// Lecture du formulaire d'une fiche de crédit (écrans /credits/nouveau et /credits/[id]?modifier) : textes saisis →
// `SaisieCredit` en entiers, ou `ErreurSaisieCredit` avec un message en français (jamais une erreur 500).
// - montants en euros lus par `parserEuros` (centimes entiers) ;
// - taux en pourcentage (« 1,35 ») converti en millièmes de pour cent (1350) sur les chiffres de la chaîne, sans
//   flottant ; 3 chiffres après la virgule au plus ; de 0 à 20 % (0 : prêt à taux zéro) ;
// - point de repère facultatif, mais le capital restant dû et sa date vont ensemble ;
// - la cohérence de la fiche (durée, différé, mensualité qui couvre les intérêts…) est vérifiée par le calcul lui-même
//   (`calculerEcheancier`), qui est donc lancé ici une première fois.
// Sans accès à la base : utilisable côté serveur et testé en unitaire.
import { instantDuJour } from "@/lib/comptes/libelle";
import { ErreurMontant, parserEuros } from "@/lib/montants";
import { calculerEcheancier, ErreurSaisieCredit, MONTANT_MAX_CENTIMES, TAUX_MAX_PCM, type FicheCredit, type TypeDiffere } from "./echeancier";

/** Fiche saisie : les champs de `FicheCredit`, plus le nom, la banque, le bien et le point de repère. */
export type SaisieCredit = FicheCredit & {
  /** Présent pour modifier une fiche existante. */
  id?: string;
  libelle: string;
  banque: string;
  bienId: string | null;
  /** Capital restant dû lu sur l'écran de la banque, et le jour de cette lecture ("AAAA-MM-JJ"). */
  repere: { centimes: number; jour: string } | null;
};

export const LONGUEUR_MAX_LIBELLE_CREDIT = 80;
export const LONGUEUR_MAX_BANQUE = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAUX = /^(\d{1,3})(?:[.,](\d+))?$/;
const ENTIER = /^\d{1,4}$/;

/** Taux saisi en pourcentage (« 1,35 », « 1.2 », « 3,125 % ») → millièmes de pour cent, sans flottant. */
export function parserTaux(texte: string): number {
  const m = TAUX.exec(texte.replace(/%/g, "").trim());
  if (!m) throw new ErreurSaisieCredit("Le taux s'écrit en pourcentage, par exemple 1,35.");
  const decimales = m[2] ?? "";
  if (decimales.length > 3) throw new ErreurSaisieCredit("Le taux s'écrit avec 3 chiffres après la virgule au plus (ex. 1,35).");
  const pcm = Number(m[1]) * 1000 + Number(decimales.padEnd(3, "0"));
  if (pcm > TAUX_MAX_PCM) throw new ErreurSaisieCredit("Le taux va de 0 à 20 %.");
  return pcm;
}

/** Centimes → texte d'un champ de saisie, sans espaces ni symbole : 100652 → "1006,52". */
export function eurosPourSaisie(centimes: number): string {
  return `${Math.floor(centimes / 100)},${String(centimes % 100).padStart(2, "0")}`;
}

/** Montant en euros d'un champ ; `nom` sert au message (« Le capital emprunté n'est pas un montant valide. »). */
function montant(texte: string, nom: string): number {
  let centimes: number;
  try {
    centimes = parserEuros(texte);
  } catch (e) {
    if (e instanceof ErreurMontant) throw new ErreurSaisieCredit(`${nom} n'est pas un montant valide.`);
    throw e;
  }
  if (centimes > MONTANT_MAX_CENTIMES) throw new ErreurSaisieCredit(`${nom} est trop grand.`);
  return centimes;
}

/** Nombre entier de mois (0 à 9999) ; sinon `message`. */
function nombreDeMois(texte: string, message: string): number {
  if (!ENTIER.test(texte)) throw new ErreurSaisieCredit(message);
  return Number(texte);
}

/**
 * Lit les champs du formulaire (`lire(nom)` renvoie le texte du champ, "" s'il est absent) : libelle, banque, bienId,
 * capital, taux, dureeMois, debut, differeType, differeMois, mensualite, assurance, repereCrd, repereJour. Lève une
 * `ErreurSaisieCredit` au premier problème.
 */
export function lireSaisieCredit(lire: (champ: string) => string): SaisieCredit {
  const t = (champ: string) => lire(champ).trim();
  const libelle = t("libelle");
  if (libelle.length < 1 || libelle.length > LONGUEUR_MAX_LIBELLE_CREDIT) throw new ErreurSaisieCredit("Le nom du crédit fait de 1 à 80 caractères.");
  const banque = t("banque");
  if (banque.length > LONGUEUR_MAX_BANQUE) throw new ErreurSaisieCredit("Le nom de la banque fait au plus 60 caractères.");
  const bienId = t("bienId");
  if (bienId !== "" && !UUID.test(bienId)) throw new ErreurSaisieCredit("Ce bien n'existe pas.");

  const capitalCentimes = montant(t("capital"), "Le capital emprunté");
  if (capitalCentimes <= 0) throw new ErreurSaisieCredit("Le capital emprunté doit être supérieur à zéro.");
  const tauxPcm = parserTaux(t("taux"));
  const dureeMois = nombreDeMois(t("dureeMois"), "La durée va de 1 à 480 mois.");
  const debut = t("debut");
  const differeType = t("differeType");
  if (!["aucun", "partiel", "total"].includes(differeType)) throw new ErreurSaisieCredit("Choisissez le type de différé.");
  const differeMois = t("differeMois") === "" ? 0 : nombreDeMois(t("differeMois"), "La durée du différé est un nombre de mois.");
  const mensualiteCentimes = montant(t("mensualite"), "La mensualité");
  const assuranceCentimes = t("assurance") === "" ? 0 : montant(t("assurance"), "L'assurance");

  const repereCrd = t("repereCrd");
  const repereJour = t("repereJour");
  let repere: SaisieCredit["repere"] = null;
  if ((repereCrd === "") !== (repereJour === "")) throw new ErreurSaisieCredit("Indiquez le capital restant dû et sa date, ou aucun des deux.");
  if (repereCrd !== "") {
    const centimes = montant(repereCrd, "Le capital restant dû");
    if (centimes < 0) throw new ErreurSaisieCredit("Le capital restant dû ne peut pas être négatif.");
    try {
      instantDuJour(repereJour);
    } catch {
      throw new ErreurSaisieCredit("La date du point de repère n'est pas valide.");
    }
    repere = { centimes, jour: repereJour };
  }

  const fiche: FicheCredit = {
    capitalCentimes,
    tauxPcm,
    dureeMois,
    debut,
    differeMois,
    differeType: differeType as TypeDiffere,
    mensualiteCentimes,
    assuranceCentimes,
  };
  // Vérifie toute la fiche, jusqu'à la mensualité qui doit couvrir les intérêts.
  calculerEcheancier(fiche);
  return { libelle, banque, bienId: bienId === "" ? null : bienId, ...fiche, repere };
}
