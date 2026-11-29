// Pièces jointes des mails : politique « non pris en charge » (la même que pour le Drive, plus les invitations, cartes
// de visite et signatures de mail, que Paperless ne sait pas lire) et état affiché de chaque pièce sur la page d'un
// mail. Fonctions pures : aucun accès réseau ni base ici.
import type { STATUTS_MAIL, STATUTS_PIECE_JOINTE, STATUTS_TELEVERSEMENT } from "@/lib/db/schema";
import { raisonNonPrisEnCharge } from "@/lib/drive/decision";

/** Types propres aux mails, sans contenu documentaire pour Paperless. */
const MIME_MAIL_NON_PRIS = new Set([
  "text/calendar",
  "text/vcard",
  "text/x-vcard",
  "application/pkcs7-signature",
  "application/x-pkcs7-signature",
]);
const EXTENSIONS_MAIL_NON_PRISES = /\.(ics|vcf|p7s)$/i;
export const MESSAGE_PIECE_MAIL_NON_PRISE = "Format non pris en charge (invitation, carte de visite ou signature).";

/** Raison fixe (affichable) pour laquelle une pièce jointe n'est pas envoyée à Paperless, ou `null`. */
export function raisonPieceNonPriseEnCharge(p: { typeMime: string; nom: string; taille: number }): string | null {
  // Le type peut porter des paramètres (« text/calendar; method=REQUEST ») et des majuscules.
  const typeMime = p.typeMime.split(";")[0]!.trim().toLowerCase();
  if (MIME_MAIL_NON_PRIS.has(typeMime) || EXTENSIONS_MAIL_NON_PRISES.test(p.nom)) return MESSAGE_PIECE_MAIL_NON_PRISE;
  return raisonNonPrisEnCharge({ typeMime, nom: p.nom, taille: p.taille });
}

export type EtatPieceJointe = {
  etat: "envoyee" | "en_attente" | "echec" | "mail_ecarte" | "ignoree" | "non_pris_en_charge";
  /** Document Paperless à ouvrir (pièce envoyée). */
  documentId: string | null;
  /** Précision affichée à côté du nom (null pour une pièce envoyée : le nom est un lien). */
  libelle: string | null;
};

/** État réel d'une pièce jointe, d'après son statut, celui de son mail et celui de son téléversement. */
export function etatPieceJointe(p: {
  nom: string;
  typeMime: string;
  taille: number;
  statut: (typeof STATUTS_PIECE_JOINTE)[number];
  statutMail: (typeof STATUTS_MAIL)[number];
  statutTeleversement: (typeof STATUTS_TELEVERSEMENT)[number] | null;
  erreurTeleversement: string | null;
  documentId: string | null;
}): EtatPieceJointe {
  if (p.documentId) return { etat: "envoyee", documentId: p.documentId, libelle: null };
  const sans = (etat: EtatPieceJointe["etat"], libelle: string): EtatPieceJointe => ({ etat, documentId: null, libelle });
  switch (p.statut) {
    case "ignoree":
      return sans("ignoree", "ignorée (image intégrée au mail)");
    case "non_pris_en_charge":
      return sans("non_pris_en_charge", `non prise en charge : ${raisonPieceNonPriseEnCharge(p) ?? "format non pris en charge."}`);
    case "en_attente_tri":
      return p.statutMail === "ecarte" ? sans("mail_ecarte", "non ajoutée : mail écarté") : sans("en_attente", "en attente du tri du mail");
    default:
      // `a_envoyer` (ou `envoyee` sans document visible) : l'état du téléversement fait foi.
      if (p.statutTeleversement === "echec") {
        return sans("echec", `n'a pas pu être ajoutée : ${p.erreurTeleversement ?? "Paperless n'a pas pu ajouter ce fichier."}`);
      }
      return sans("en_attente", "en cours d'ajout");
  }
}
