// Tâche « releve-mails » : lit la boîte Gmail du foyer (dossier « Tous les messages », EN LECTURE SEULE) et enregistre
// les mails, leurs pièces jointes et un curseur de reprise. Les mails neufs passent d'abord, puis l'historique est
// remonté du plus récent au plus ancien, au plus 2 000 numéros de mails par exécution (lots de 50, une transaction par lot).
//
// Lecture seule : la boîte est ouverte avec EXAMINE (`readOnly: true`) et imapflow lit les sources avec BODY.PEEK ;
// aucun indicateur (\Seen, étiquette…) n'est jamais posé. Le dossier est repéré par son attribut `\All`, jamais par son
// nom (Gmail le traduit). Aucun contenu de mail, adresse ou objet n'est journalisé ni placé dans un message d'erreur.
// L'adaptateur IMAP reste mince : la logique testée est dans src/lib/mails.
import { ImapFlow } from "imapflow";
import { configImap } from "@/lib/connecteurs/config";
import { analyserMail } from "@/lib/mails/analyse";
import { curseurApres, prochainLot, type CurseurImap } from "@/lib/mails/curseur";
import { enregistrerLotTolerant, type MailRecu } from "@/lib/mails/stockage";
import { db } from "@/lib/db";
import { curseurImap } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_RELEVE_MAILS = "releve-mails";
export const INTERVALLE_RELEVE_MAILS_MINUTES = 5;
// 300 numéros prenaient environ 1 min : 2 000 tiennent largement dans l'expiration de 15 min, et le premier passage
// sur une boîte de ~140 000 numéros prend quelques heures au lieu de plusieurs jours.
const MAILS_MAX_PAR_EXECUTION = 2000;
const TAILLE_LOT = 50;

async function releverMails(signal: AbortSignal): Promise<void> {
  const config = await configImap();
  if (!config) return; // non configuré : fin sans rien faire

  const client = new ImapFlow({
    host: config.hote,
    port: config.port,
    secure: true,
    auth: { user: config.utilisateur, pass: config.motDePasse },
    logger: false,
  });
  // Une erreur de socket tardive ne doit pas faire tomber le processus ; l'exécution échoue par ses propres await.
  client.on("error", () => {});
  const fermer = () => client.close();
  signal.addEventListener("abort", fermer, { once: true });

  try {
    await client.connect();
    const dossier = (await client.list()).find((d) => d.specialUse === "\\All");
    if (!dossier) throw new Error("Dossier « Tous les messages » (\\All) introuvable dans la boîte.");
    const boite = dossier.path;
    const statut = await client.status(boite, { messages: true });
    const totalBoite = statut ? (statut.messages ?? 0) : 0;

    const verrou = await client.getMailboxLock(boite, { readOnly: true });
    try {
      const uidValidity = Number(client.mailbox ? client.mailbox.uidValidity : 0);
      const uidSuivant = client.mailbox ? client.mailbox.uidNext : undefined;
      if (!Number.isInteger(uidSuivant) || uidSuivant === undefined || uidSuivant < 1) {
        throw new Error("Le serveur n'a pas fourni UIDNEXT pour la boîte.");
      }
      const [existant] = await db.select().from(curseurImap).where(eq(curseurImap.boite, boite));
      let curseur: CurseurImap | null = existant
        ? {
            uidValidity: existant.uidValidity,
            uidHaut: existant.uidHaut,
            uidBas: existant.uidBas,
            totalBoite: existant.totalBoite,
          }
        : null;

      let traites = 0;
      while (traites < MAILS_MAX_PAR_EXECUTION && !signal.aborted) {
        const lot = prochainLot(curseur, { uidValidity, uidSuivant }, Math.min(TAILLE_LOT, MAILS_MAX_PAR_EXECUTION - traites));
        if (lot.mode === "fini") break;

        const bornes = lot.mode === "nouveaux" ? `${lot.de}:${lot.a}` : `${lot.a}:${lot.de}`;
        const recus: MailRecu[] = [];
        for await (const m of client.fetch(bornes, { uid: true, source: true, emailId: true, threadId: true, labels: true }, { uid: true })) {
          if (!m.emailId) throw new Error("Le serveur ne fournit pas X-GM-MSGID : boîte non Gmail ?");
          const base = { gmMsgid: m.emailId, uid: m.uid, filId: m.threadId ?? m.emailId, libelles: [...(m.labels ?? [])] };
          let analyse: MailRecu["analyse"];
          try {
            if (!m.source) throw new Error("source absente");
            analyse = await analyserMail(m.source);
          } catch {
            // Message volontairement sans contenu du mail.
            analyse = { erreur: "Source du mail illisible : analyse impossible." };
          }
          recus.push({ ...base, analyse });
        }
        if (signal.aborted) return; // arrêt demandé : on n'écrit pas ce lot, il sera relu

        const suivant = curseurApres(curseur, lot, uidValidity, totalBoite);
        await enregistrerLotTolerant(boite, suivant, recus);
        curseur = suivant;
        traites += Math.abs(lot.de - lot.a) + 1;
        console.log(`[releve-mails] lot enregistré : ${recus.length} mail(s)`);
      }
    } finally {
      verrou.release();
    }
    await client.logout();
  } finally {
    signal.removeEventListener("abort", fermer);
    client.close();
  }
}

export const releveMails: DefinitionTache = {
  nom: NOM_RELEVE_MAILS,
  intervalleMinutes: INTERVALLE_RELEVE_MAILS_MINUTES,
  expirationSecondes: 15 * 60,
  executer: ({ signal }) => releverMails(signal),
};
