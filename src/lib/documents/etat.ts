// État de la collecte et décisions humaines sur les mails : compteurs « zéro perte » de l'écran Documents, listes
// paginées (À vérifier, Écartés, erreurs, téléversements en échec, pièces jointes non prises en charge) et décision
// Garder / Écarter / Repêcher ; résumé des documents (tuiles de l'onglet Progression).
//
// Invariant des compteurs de mails (vérifié par tests/integration/etat-documents.test.ts) :
//   recus = aClasser + foyer + ecartes + aVerifier + erreurs
// où `erreurs` ne compte QUE les mails au statut « erreur ». Les mails « foyer » dont l'indexation a échoué
// (`erreur_index`) restent dans `foyer` et sont comptés à part dans `erreursIndex` : rien n'est compté deux fois dans
// l'invariant et rien ne disparaît. `boite` (messages présents dans la boîte) est null avant la première relève.
import { and, count, desc, eq, inArray, isNotNull, isNull, max, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { curseurImap, document, fichierDrive, mail, pieceJointe, regleTri, televersement } from "@/lib/db/schema";
import { journaliser } from "@/lib/audit";
import { raisonPieceNonPriseEnCharge } from "@/lib/mails/pieces";
import { adresseNue, appliquerDecision } from "@/lib/mails/tri";

export type EtatCollecte = {
  mails: {
    boite: number | null;
    recus: number;
    aClasser: number;
    foyer: number;
    indexes: number;
    ecartes: number;
    aVerifier: number;
    erreurs: number;
    erreursIndex: number;
  };
  drive: { vus: number; envoyes: number; indexes: number; nonPrisEnCharge: number; erreurs: number };
  televersements: { enAttente: number; echecs: number };
  piecesJointes: { nonPrisesEnCharge: number };
};

export const TAILLE_PAGE = 50;

export async function compterEtat(): Promise<EtatCollecte> {
  const [parStatut, [boite], [indexes], [erreursIndex], driveStatuts, [driveIndexes], televersements, [piecesNonPrises]] = await Promise.all([
    db.select({ statut: mail.statut, n: count() }).from(mail).groupBy(mail.statut),
    db.select({ n: sql<number>`coalesce(sum(${curseurImap.totalBoite}), 0)::int`, nb: count() }).from(curseurImap),
    db.select({ n: count() }).from(mail).where(and(eq(mail.statut, "foyer"), isNotNull(mail.indexeAt))),
    db.select({ n: count() }).from(mail).where(and(eq(mail.statut, "foyer"), isNotNull(mail.erreurIndex))),
    db.select({ statut: fichierDrive.statut, n: count() }).from(fichierDrive).groupBy(fichierDrive.statut),
    db
      .select({ n: count() })
      .from(fichierDrive)
      .innerJoin(document, eq(document.id, fichierDrive.documentId))
      .where(and(eq(fichierDrive.statut, "envoye"), isNotNull(document.indexeAt))),
    db.select({ statut: televersement.statut, n: count() }).from(televersement).groupBy(televersement.statut),
    db.select({ n: count() }).from(pieceJointe).where(eq(pieceJointe.statut, "non_pris_en_charge")),
  ]);
  const m = (s: string) => parStatut.find((l) => l.statut === s)?.n ?? 0;
  const d = (s: string) => driveStatuts.find((l) => l.statut === s)?.n ?? 0;
  const t = (s: string) => televersements.find((l) => l.statut === s)?.n ?? 0;
  return {
    mails: {
      boite: boite && boite.nb > 0 ? boite.n : null,
      recus: parStatut.reduce((somme, l) => somme + l.n, 0),
      aClasser: m("a_classer"),
      foyer: m("foyer"),
      indexes: indexes?.n ?? 0,
      ecartes: m("ecarte"),
      aVerifier: m("a_verifier"),
      erreurs: m("erreur"),
      erreursIndex: erreursIndex?.n ?? 0,
    },
    drive: {
      vus: driveStatuts.reduce((somme, l) => somme + l.n, 0),
      envoyes: d("envoye"),
      indexes: driveIndexes?.n ?? 0,
      nonPrisEnCharge: d("non_pris_en_charge"),
      erreurs: d("erreur"),
    },
    televersements: { enAttente: t("a_envoyer") + t("en_cours"), echecs: t("echec") },
    piecesJointes: { nonPrisesEnCharge: piecesNonPrises?.n ?? 0 },
  };
}

export type ResumeDocuments = {
  /** Documents dans l'archive, versions actuelles seulement (une ancienne version remplacée n'est pas recomptée). */
  archives: number;
  /** Documents déposés depuis l'appli (versions actuelles). */
  deposes: number;
  /** Arrivée du dernier dépôt, ou null. */
  dernierDepot: Date | null;
  /** null : aucune boîte relevée ; false : l'historique de la boîte est encore en cours de relève (même règle que l'accueil). */
  releveTerminee: boolean | null;
};

/** Résumé des documents et de la relève pour l'onglet Progression (requêtes SQL simples, sans appel réseau). */
export async function resumeDocuments(): Promise<ResumeDocuments> {
  const [[archives], [depots], [curseur]] = await Promise.all([
    db.select({ n: count() }).from(document).where(isNull(document.remplacePar)),
    db
      .select({ n: count(), dernier: max(document.creeAt) })
      .from(document)
      .where(and(eq(document.origine, "depot"), isNull(document.remplacePar))),
    db.select({ uidBas: max(curseurImap.uidBas) }).from(curseurImap),
  ]);
  const uidBas = curseur?.uidBas ?? null;
  return {
    archives: archives?.n ?? 0,
    deposes: depots?.n ?? 0,
    dernierDepot: depots?.dernier ?? null,
    releveTerminee: uidBas === null ? null : uidBas <= 1,
  };
}

export type LigneMail = { id: string; expediteur: string; objet: string; dateMail: Date | null; creeAt: Date };

/** Page `page` (à partir de 1) des mails d'un statut, du plus récent au plus ancien, avec le total. */
export async function listerMails(
  statut: "ecarte" | "a_verifier",
  page: number,
  taille = TAILLE_PAGE,
): Promise<{ lignes: LigneMail[]; total: number }> {
  const p = Number.isInteger(page) && page > 0 ? page : 1;
  const [lignes, [total]] = await Promise.all([
    db
      .select({ id: mail.id, expediteur: mail.expediteur, objet: mail.objet, dateMail: mail.dateMail, creeAt: mail.creeAt })
      .from(mail)
      .where(eq(mail.statut, statut))
      .orderBy(desc(sql`coalesce(${mail.dateMail}, ${mail.creeAt})`), desc(mail.id))
      .limit(taille)
      .offset((p - 1) * taille),
    db.select({ n: count() }).from(mail).where(eq(mail.statut, statut)),
  ]);
  return { lignes, total: total?.n ?? 0 };
}

/** Message affiché pour un téléversement en échec sans message enregistré. */
export const MESSAGE_TELEVERSEMENT_ECHEC = "Paperless n'a pas pu ajouter ce fichier.";

/**
 * Mails, documents, fichiers et pièces jointes à regarder, avec leurs messages fixes (jamais de contenu) : au plus 50
 * de chaque. Un téléversement en échec issu d'une pièce jointe porte l'id de son mail (lien vers la page du mail).
 */
export async function listerErreurs() {
  const [mailsEnErreur, mailsIndexation, documentsIndexation, driveProbleme, echecs, piecesNonPrises] = await Promise.all([
    db.select({ id: mail.id, expediteur: mail.expediteur, objet: mail.objet, message: mail.erreur }).from(mail).where(eq(mail.statut, "erreur")).limit(TAILLE_PAGE),
    db.select({ id: mail.id, expediteur: mail.expediteur, objet: mail.objet, message: mail.erreurIndex }).from(mail).where(and(eq(mail.statut, "foyer"), isNotNull(mail.erreurIndex))).limit(TAILLE_PAGE),
    db.select({ id: document.id, titre: document.titre, message: document.erreurIndex }).from(document).where(isNotNull(document.erreurIndex)).limit(TAILLE_PAGE),
    db.select({ nom: fichierDrive.nom, statut: fichierDrive.statut, message: fichierDrive.erreur }).from(fichierDrive).where(inArray(fichierDrive.statut, ["non_pris_en_charge", "erreur"])).orderBy(fichierDrive.nom).limit(TAILLE_PAGE),
    db
      .select({ id: televersement.id, nom: televersement.nom, origine: televersement.origine, message: televersement.erreur, mailId: pieceJointe.mailId })
      .from(televersement)
      .leftJoin(pieceJointe, and(eq(televersement.origine, "piece_jointe"), sql`${pieceJointe.id}::text = ${televersement.origineId}`))
      .where(eq(televersement.statut, "echec"))
      .orderBy(desc(televersement.majAt), televersement.id)
      .limit(TAILLE_PAGE),
    db
      .select({ id: pieceJointe.id, nom: pieceJointe.nom, typeMime: pieceJointe.typeMime, taille: pieceJointe.taille, mailId: pieceJointe.mailId })
      .from(pieceJointe)
      .where(eq(pieceJointe.statut, "non_pris_en_charge"))
      .orderBy(pieceJointe.nom, pieceJointe.id)
      .limit(TAILLE_PAGE),
  ]);
  return {
    mailsEnErreur,
    mailsIndexation,
    documentsIndexation,
    driveProbleme,
    televersementsEchec: echecs.map((t) => ({ ...t, message: t.message ?? MESSAGE_TELEVERSEMENT_ECHEC })),
    piecesNonPrises: piecesNonPrises.map((p) => ({
      id: p.id,
      nom: p.nom,
      mailId: p.mailId,
      raison: raisonPieceNonPriseEnCharge(p) ?? "Format non pris en charge.",
    })),
  };
}

/**
 * Décision humaine sur un mail (Garder / Écarter / Repêcher). Avec `toujoursPourExpediteur`, la règle « expéditeur »
 * (adresse nue en minuscules) est créée ou mise à jour dans la même transaction, puis appliquée aux autres mails du
 * même expéditeur encore « à classer » ou « à vérifier » (jamais à ceux qu'un humain a déjà tranchés).
 */
export async function deciderMail(
  mailId: string,
  decision: "foyer" | "ecarte",
  toujoursPourExpediteur: boolean,
  utilisateurId: string | null,
): Promise<boolean> {
  const trouve = await db.transaction(async (tx) => {
    const [m] = await tx.select({ expediteur: mail.expediteur }).from(mail).where(eq(mail.id, mailId));
    if (!m) return false;
    await appliquerDecision(mailId, decision, "humain", tx);
    if (toujoursPourExpediteur) {
      const adresse = adresseNue(m.expediteur);
      if (adresse.includes("@")) {
        await tx
          .insert(regleTri)
          .values({ type: "expediteur", valeur: adresse, decision, creePar: utilisateurId })
          .onConflictDoUpdate({ target: [regleTri.type, regleTri.valeur], set: { decision, creePar: utilisateurId } });
        const candidats = await tx
          .select({ id: mail.id, expediteur: mail.expediteur })
          .from(mail)
          .where(and(inArray(mail.statut, ["a_classer", "a_verifier"]), sql`position(${adresse} in lower(${mail.expediteur})) > 0`));
        for (const c of candidats) {
          if (c.id !== mailId && adresseNue(c.expediteur) === adresse) await appliquerDecision(c.id, decision, "regle", tx);
        }
      }
    }
    return true;
  });
  if (trouve) {
    await journaliser({
      utilisateurId,
      action: "mail.tri_manuel",
      cible: mailId,
      details: { mailId, decision, regle: toujoursPourExpediteur },
    });
  }
  return trouve;
}
