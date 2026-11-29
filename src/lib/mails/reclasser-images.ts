// Ménage des images intégrées au corps des mails (logos, bandeaux, signatures) enregistrées avant la règle « une image en
// ligne est toujours ignorée » (src/lib/mails/stockage.ts). Pour chaque mail qui a des images dont `en_ligne` est inconnu
// (null), la source est relue dans la boîte (fonction `lireSource` injectée : l'accès IMAP, en lecture seule, est dans
// scripts/reclasser-images-mails.ts), réanalysée, et chaque pièce est retrouvée par son empreinte SHA-256 :
//  - image jointe : `en_ligne` = faux, rien d'autre ;
//  - image en ligne : le document Paperless (si le téléversement est terminé et que personne d'autre ne s'en sert), le
//    document local avec ses fragments et le téléversement sont supprimés ; la pièce devient « ignoree », sans contenu.
// Un téléversement « en_cours » est laissé en l'état et signalé (le script peut être relancé). Une transaction par mail ;
// suppression Paperless avant les écritures en base : si la transaction échoue, la relance retrouve un document absent
// (404 toléré) et termine le travail. En simulation, tout tourne dans une transaction globale annulée à la fin et aucun
// appel Paperless n'est fait. Rien d'identifiant (adresse, objet, nom de fichier) n'est renvoyé ni écrit dans les journaux.
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { document, fichierDrive, fragment, mail, pieceJointe, televersement } from "@/lib/db/schema";
import { analyserMail } from "@/lib/mails/analyse";
import type { ClientPaperless } from "@/lib/paperless/client";

export type ResumeReclassement = {
  mailsRelus: number;
  imagesEnLigne: number;
  documentsPaperlessSupprimes: number;
  televersementsSupprimes: number;
  piecesIgnorees: number;
  mailsIntrouvables: number;
  /** Images en ligne dont le téléversement est en cours d'envoi : à traiter à la prochaine relance. */
  enCours: number;
  /** Mails dont le traitement a échoué (source illisible, Paperless absent ou en panne) : laissés tels quels. */
  mailsEnErreur: number;
  /** Pièces absentes de la source relue (empreinte inconnue) : laissées telles quelles. */
  piecesNonRetrouvees: number;
};

export type DepsReclassement = {
  /** Client Paperless ; `null` si non configuré (les mails qui en ont besoin sont comptés en erreur). */
  paperless: ClientPaperless | null;
  /** Source brute du mail dans la boîte, ou `null` s'il est introuvable. */
  lireSource: (m: { id: string; uid: number; gmMsgid: string }) => Promise<Buffer | null>;
  /** N'écrit ni ne supprime rien : renvoie les comptes que donnerait une vraie exécution. */
  simulation?: boolean;
};

type Base = Pick<typeof db, "select" | "delete" | "update" | "transaction">;
const ANNULATION = Symbol("simulation");

const vide = (): ResumeReclassement => ({
  mailsRelus: 0,
  imagesEnLigne: 0,
  documentsPaperlessSupprimes: 0,
  televersementsSupprimes: 0,
  piecesIgnorees: 0,
  mailsIntrouvables: 0,
  enCours: 0,
  mailsEnErreur: 0,
  piecesNonRetrouvees: 0,
});

/** Traite un mail dans la transaction donnée ; renvoie ses comptes (ajoutés au résumé seulement si elle réussit). */
async function traiterMail(tx: Base, mailId: string, analyse: Awaited<ReturnType<typeof analyserMail>>, deps: DepsReclassement): Promise<ResumeReclassement> {
  const r = vide();
  const pieces = await tx
    .select()
    .from(pieceJointe)
    .where(and(eq(pieceJointe.mailId, mailId), sql`${pieceJointe.typeMime} like 'image/%'`, isNull(pieceJointe.enLigne), ne(pieceJointe.statut, "ignoree")))
    .for("update");
  for (const p of pieces) {
    // Première pièce de la source portant cette empreinte : même choix que l'enregistrement (unique mail + empreinte).
    const source = analyse.pieces.find((a) => a.sha256 === p.sha256);
    if (!source) {
      r.piecesNonRetrouvees++;
      continue;
    }
    if (!source.enLigne) {
      await tx.update(pieceJointe).set({ enLigne: false }).where(eq(pieceJointe.id, p.id));
      continue;
    }
    r.imagesEnLigne++;
    const [t] = await tx
      .select()
      .from(televersement)
      .where(and(eq(televersement.origine, "piece_jointe"), eq(televersement.origineId, p.id)))
      .for("update");
    if (t?.statut === "en_cours") {
      r.enCours++;
      continue;
    }
    if (t) {
      const documentId = t.statut === "termine" ? t.documentId : null;
      await tx.delete(televersement).where(eq(televersement.id, t.id));
      r.televersementsSupprimes++;
      if (documentId) {
        // Le document n'est supprimé que si plus aucun téléversement ni fichier Drive n'y renvoie (même contenu, même document).
        const [autreT] = await tx.select({ id: televersement.id }).from(televersement).where(eq(televersement.documentId, documentId)).limit(1);
        const [autreD] = await tx.select({ id: fichierDrive.driveId }).from(fichierDrive).where(eq(fichierDrive.documentId, documentId)).limit(1);
        if (!autreT && !autreD) {
          const [doc] = await tx.select({ paperlessId: document.paperlessId }).from(document).where(eq(document.id, documentId));
          if (doc) {
            if (!deps.simulation) {
              if (!deps.paperless) throw new Error("Paperless n'est pas configuré.");
              await deps.paperless.supprimerDocument(doc.paperlessId);
            }
            await tx.delete(fragment).where(eq(fragment.documentId, documentId));
            await tx.delete(document).where(eq(document.id, documentId));
            r.documentsPaperlessSupprimes++;
          }
        }
      }
    }
    await tx.update(pieceJointe).set({ enLigne: true, statut: "ignoree", contenu: null, televersementId: null }).where(eq(pieceJointe.id, p.id));
    r.piecesIgnorees++;
  }
  return r;
}

async function parcourir(base: Base, deps: DepsReclassement, resume: ResumeReclassement): Promise<void> {
  const mails = await base
    .select({ id: mail.id, uid: mail.uid, gmMsgid: mail.gmMsgid })
    .from(mail)
    .where(
      inArray(
        mail.id,
        base
          .select({ id: pieceJointe.mailId })
          .from(pieceJointe)
          .where(and(sql`${pieceJointe.typeMime} like 'image/%'`, isNull(pieceJointe.enLigne), ne(pieceJointe.statut, "ignoree"))),
      ),
    )
    .orderBy(mail.uid);
  for (const m of mails) {
    try {
      const source = await deps.lireSource(m);
      if (!source) {
        resume.mailsIntrouvables++;
        continue;
      }
      const analyse = await analyserMail(source);
      const comptes = await base.transaction((tx) => traiterMail(tx as unknown as Base, m.id, analyse, deps));
      resume.mailsRelus++;
      for (const cle of Object.keys(comptes) as (keyof ResumeReclassement)[]) resume[cle] += comptes[cle];
    } catch {
      // Aucun détail : le message pourrait citer un contenu de mail. Le mail reste tel quel, une relance le reprendra.
      resume.mailsEnErreur++;
    }
  }
}

export async function reclasserImagesEnLigne(deps: DepsReclassement): Promise<ResumeReclassement> {
  const resume = vide();
  if (!deps.simulation) {
    await parcourir(db, deps, resume);
    return resume;
  }
  // Simulation : tout est exécuté puis annulé, pour que les comptes tiennent compte des suppressions précédentes.
  try {
    await db.transaction(async (tx) => {
      await parcourir(tx as unknown as Base, deps, resume);
      throw ANNULATION;
    });
  } catch (e) {
    if (e !== ANNULATION) throw e;
  }
  return resume;
}
