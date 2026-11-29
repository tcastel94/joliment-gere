// Tests de la politique « non pris en charge » des pièces jointes (même règle que le Drive) et de l'état affiché de
// chaque pièce jointe sur la page d'un mail.
import { expect, test } from "vitest";
import { etatPieceJointe, raisonPieceNonPriseEnCharge } from "@/lib/mails/pieces";

const p = (typeMime: string, nom = "fichier", taille = 1000) => ({ typeMime, nom, taille });

test("mêmes refus que le Drive : vidéo, audio, archives, plus de 100 Mo", () => {
  expect(raisonPieceNonPriseEnCharge(p("video/mp4"))).toBe("Format non pris en charge (vidéo, audio ou archive).");
  expect(raisonPieceNonPriseEnCharge(p("audio/mpeg"))).not.toBeNull();
  expect(raisonPieceNonPriseEnCharge(p("application/zip"))).not.toBeNull();
  expect(raisonPieceNonPriseEnCharge(p("application/octet-stream", "photos.7z"))).not.toBeNull();
  expect(raisonPieceNonPriseEnCharge(p("application/pdf", "gros.pdf", 101 * 1024 * 1024))).toBe("Fichier trop volumineux (plus de 100 Mo).");
});

test("invitations, cartes de visite et signatures de mail : non prises en charge", () => {
  for (const type of ["text/calendar", "text/vcard", "text/x-vcard", "application/pkcs7-signature", "application/x-pkcs7-signature"]) {
    expect(raisonPieceNonPriseEnCharge(p(type))).toBe("Format non pris en charge (invitation, carte de visite ou signature).");
  }
  expect(raisonPieceNonPriseEnCharge(p("TEXT/Calendar; charset=utf-8"))).not.toBeNull();
  expect(raisonPieceNonPriseEnCharge(p("application/octet-stream", "smime.p7s"))).not.toBeNull();
  expect(raisonPieceNonPriseEnCharge(p("application/octet-stream", "invite.ics"))).not.toBeNull();
  expect(raisonPieceNonPriseEnCharge(p("application/octet-stream", "contact.vcf"))).not.toBeNull();
});

test("PDF, images et documents bureautiques : pris en charge", () => {
  for (const type of ["application/pdf", "image/jpeg", "image/png", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain"]) {
    expect(raisonPieceNonPriseEnCharge(p(type, "doc"))).toBeNull();
  }
});

const base = { nom: "a.pdf", typeMime: "application/pdf", taille: 10, statutMail: "foyer" as const, statutTeleversement: null, erreurTeleversement: null, documentId: null };

test("état d'une pièce : envoyée (lien), en cours, échec, en attente du tri, mail écarté, ignorée, non prise en charge", () => {
  expect(etatPieceJointe({ ...base, statut: "envoyee", documentId: "d1" })).toEqual({ etat: "envoyee", documentId: "d1", libelle: null });
  expect(etatPieceJointe({ ...base, statut: "a_envoyer", statutTeleversement: "en_cours" })).toMatchObject({ etat: "en_attente", libelle: "en cours d'ajout" });
  expect(etatPieceJointe({ ...base, statut: "a_envoyer", statutTeleversement: "echec", erreurTeleversement: "Paperless a refusé le fichier." })).toEqual({
    etat: "echec",
    documentId: null,
    libelle: "n'a pas pu être ajoutée : Paperless a refusé le fichier.",
  });
  expect(etatPieceJointe({ ...base, statut: "en_attente_tri", statutMail: "a_verifier" })).toMatchObject({ etat: "en_attente", libelle: "en attente du tri du mail" });
  expect(etatPieceJointe({ ...base, statut: "en_attente_tri", statutMail: "ecarte" })).toMatchObject({ etat: "mail_ecarte", libelle: "non ajoutée : mail écarté" });
  expect(etatPieceJointe({ ...base, statut: "ignoree", typeMime: "image/png" })).toMatchObject({ etat: "ignoree", libelle: "ignorée (image intégrée au mail)" });
  expect(etatPieceJointe({ ...base, statut: "non_pris_en_charge", typeMime: "text/calendar" })).toMatchObject({
    etat: "non_pris_en_charge",
    libelle: "non prise en charge : Format non pris en charge (invitation, carte de visite ou signature).",
  });
});
