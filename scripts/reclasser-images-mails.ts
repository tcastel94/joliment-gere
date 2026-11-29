// Ménage des images intégrées aux mails déjà enregistrées : pnpm jg:reclasser-images [--simulation]
// (en production : node dist/reclasser-images-mails.js [--simulation]). La logique est dans
// src/lib/mails/reclasser-images.ts ; ce script ne fait que l'accès IMAP, EN LECTURE SEULE (boîte « Tous les messages »
// repérée par `\All`, ouverte avec `readOnly: true`, sources lues sans poser aucun indicateur), et l'affichage du résumé.
// Un mail est relu par son UID ; si l'UID ne désigne plus le même message (X-GM-MSGID différent), il est cherché par
// X-GM-MSGID. Aucune adresse, aucun objet ni nom de fichier n'est affiché. Relançable : un second passage ne fait rien.
import "dotenv/config";
import { parseArgs } from "node:util";
import { ImapFlow } from "imapflow";
import { configImap } from "@/lib/connecteurs/config";
import { fermerDb } from "@/lib/db";
import { reclasserImagesEnLigne } from "@/lib/mails/reclasser-images";
import { obtenirClientPaperless } from "@/lib/paperless/client";
import { resumerErreur } from "@/lib/resume-erreur";

const USAGE = "Usage : pnpm jg:reclasser-images [--simulation]";

async function principal(): Promise<void> {
  const { values } = parseArgs({ options: { simulation: { type: "boolean", default: false } } });
  const simulation = values.simulation === true;

  const config = await configImap();
  if (!config) {
    console.error("La boîte mail n'est pas configurée (adresse et mot de passe d'application).");
    process.exitCode = 2;
    return;
  }
  const paperless = await obtenirClientPaperless();

  const client = new ImapFlow({
    host: config.hote,
    port: config.port,
    secure: true,
    auth: { user: config.utilisateur, pass: config.motDePasse },
    logger: false,
  });
  client.on("error", () => {});
  await client.connect();
  try {
    const dossier = (await client.list()).find((d) => d.specialUse === "\\All");
    if (!dossier) throw new Error("Dossier « Tous les messages » (\\All) introuvable dans la boîte.");
    const verrou = await client.getMailboxLock(dossier.path, { readOnly: true });
    try {
      const lireParUid = async (uid: number, gmMsgid: string): Promise<Buffer | null> => {
        const m = await client.fetchOne(String(uid), { uid: true, source: true, emailId: true }, { uid: true });
        return m && m.emailId === gmMsgid && m.source ? m.source : null;
      };
      const resume = await reclasserImagesEnLigne({
        paperless,
        simulation,
        lireSource: async (m) => {
          const direct = await lireParUid(m.uid, m.gmMsgid);
          if (direct) return direct;
          // L'UID ne correspond plus (boîte renumérotée) : recherche par X-GM-MSGID.
          const trouves = await client.search({ emailId: m.gmMsgid }, { uid: true });
          const uid = Array.isArray(trouves) ? trouves[0] : undefined;
          return uid === undefined ? null : lireParUid(uid, m.gmMsgid);
        },
      });
      console.log(simulation ? "SIMULATION : rien n'a été modifié ni supprimé." : "Ménage terminé.");
      console.log(`  mails relus                    : ${resume.mailsRelus}`);
      console.log(`  images en ligne trouvées       : ${resume.imagesEnLigne}`);
      console.log(`  documents Paperless supprimés  : ${resume.documentsPaperlessSupprimes}`);
      console.log(`  téléversements supprimés       : ${resume.televersementsSupprimes}`);
      console.log(`  pièces passées en « ignorée »  : ${resume.piecesIgnorees}`);
      console.log(`  mails introuvables             : ${resume.mailsIntrouvables}`);
      console.log(`  envois en cours (à relancer)   : ${resume.enCours}`);
      console.log(`  mails en erreur (à relancer)   : ${resume.mailsEnErreur}`);
      console.log(`  pièces non retrouvées          : ${resume.piecesNonRetrouvees}`);
      if (resume.enCours > 0 || resume.mailsEnErreur > 0) console.log("Relancer le script pour terminer les mails restants.");
    } finally {
      verrou.release();
    }
    await client.logout();
  } finally {
    client.close();
  }
}

principal()
  .catch((e: unknown) => {
    console.error(`Erreur : ${resumerErreur(e)}\n${USAGE}`);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());
