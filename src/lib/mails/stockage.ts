// Enregistrement d'un lot de mails relevés, en UNE transaction (contrat des tâches du worker) : mails, pièces jointes
// et curseur de reprise avancent ensemble ou pas du tout. Idempotent : un mail déjà connu (même X-GM-MSGID, quel que
// soit son UID ou ses libellés) n'est jamais réécrit. Une pièce jointe dans un format que Paperless ne lit pas
// (src/lib/mails/pieces.ts) est enregistrée « non_pris_en_charge », sans son contenu. Une IMAGE intégrée au corps du mail
// (logo, bandeau, signature : `enLigne`) est « ignoree » quelle que soit sa taille, contenu jeté ; une image explicitement
// jointe est gardée. Une autre pièce en ligne n'est ignorée que si elle est petite. `en_ligne` est mémorisé pour le ménage
// des anciennes lignes (src/lib/mails/reclasser-images.ts).
import { db } from "@/lib/db";
import { curseurImap, mail, pieceJointe } from "@/lib/db/schema";
import type { MailAnalyse } from "@/lib/mails/analyse";
import type { CurseurImap } from "@/lib/mails/curseur";
import { raisonPieceNonPriseEnCharge } from "@/lib/mails/pieces";

export type MailRecu = {
  gmMsgid: string;
  uid: number;
  filId: string;
  libelles: string[];
  analyse: MailAnalyse | { erreur: string };
};

/** Une pièce en ligne NON image plus petite que ceci est ignorée et son contenu jeté (les images en ligne le sont toujours). */
export const TAILLE_MIN_IMAGE_EN_LIGNE = 20 * 1024;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Vrai pour une pièce à ne pas conserver : image intégrée au mail, ou petite pièce en ligne d'un autre type. */
export function pieceIgnoree(p: { type: string; enLigne: boolean; taille: number }): boolean {
  if (!p.enLigne) return false;
  return p.type.toLowerCase().startsWith("image/") || p.taille < TAILLE_MIN_IMAGE_EN_LIGNE;
}

/** Écrit un mail et ses pièces jointes dans la transaction donnée (rien si le mail est déjà connu). */
async function ecrireMail(tx: Tx, m: MailRecu): Promise<void> {
  const base = { gmMsgid: m.gmMsgid, uid: m.uid, filId: m.filId, libelles: m.libelles };
  const valeurs =
    "erreur" in m.analyse
      ? { ...base, statut: "erreur" as const, erreur: m.analyse.erreur }
      : {
          ...base,
          expediteur: m.analyse.expediteur,
          destinataires: m.analyse.destinataires,
          objet: m.analyse.objet,
          dateMail: m.analyse.date,
          texte: m.analyse.texte,
          entetes: m.analyse.entetes,
        };
  const [cree] = await tx.insert(mail).values(valeurs).onConflictDoNothing({ target: mail.gmMsgid }).returning({ id: mail.id });
  // Mail déjà connu : ses pièces jointes ont été écrites dans la même transaction que lui.
  if (!cree || "erreur" in m.analyse) return;
  for (const p of m.analyse.pieces) {
    const ignoree = pieceIgnoree(p);
    // Format que Paperless ne lit pas (même règle que le Drive, plus invitations et signatures) : ni envoyé ni gardé.
    const nonPrise = !ignoree && raisonPieceNonPriseEnCharge({ typeMime: p.type, nom: p.nom, taille: p.taille }) !== null;
    await tx
      .insert(pieceJointe)
      .values({
        mailId: cree.id,
        nom: p.nom,
        typeMime: p.type,
        taille: p.taille,
        sha256: p.sha256,
        enLigne: p.enLigne,
        contenu: ignoree || nonPrise ? null : p.contenu,
        statut: ignoree ? "ignoree" : nonPrise ? "non_pris_en_charge" : "en_attente_tri",
      })
      .onConflictDoNothing({ target: [pieceJointe.mailId, pieceJointe.sha256] });
  }
}

async function ecrireCurseur(tx: Tx, boite: string, curseur: CurseurImap): Promise<void> {
  await tx
    .insert(curseurImap)
    .values({ boite, ...curseur })
    .onConflictDoUpdate({ target: curseurImap.boite, set: { ...curseur, majAt: new Date() } });
}

/** Stricte : tout ou rien. Une erreur sur un seul mail annule le lot entier. */
export async function enregistrerLot(boite: string, curseur: CurseurImap, mails: MailRecu[]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const m of mails) await ecrireMail(tx, m);
    await ecrireCurseur(tx, boite, curseur);
  });
}

const sansNul = (s: string) => s.replaceAll("\u0000", "");

/**
 * Tolérante : un mail que la base refuse ne doit pas bloquer la relève. Chaque mail est écrit dans son propre
 * point de sauvegarde (équivalent à une reprise mail par mail, mais dans la même transaction que le curseur) ;
 * celui qui échoue devient une ligne `erreur` au message sans contenu, et le curseur avance quand même.
 */
export async function enregistrerLotTolerant(boite: string, curseur: CurseurImap, mails: MailRecu[]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const m of mails) {
      try {
        await tx.transaction((sp) => ecrireMail(sp, m));
      } catch {
        await ecrireMail(tx, {
          gmMsgid: sansNul(m.gmMsgid),
          uid: m.uid,
          filId: sansNul(m.filId),
          libelles: m.libelles.map(sansNul),
          analyse: { erreur: "Enregistrement du mail impossible : contenu refusé par la base." },
        });
      }
    }
    await ecrireCurseur(tx, boite, curseur);
  });
}
