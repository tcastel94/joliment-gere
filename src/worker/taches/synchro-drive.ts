// Tâche « synchro-drive » : copie à sens unique du Drive du foyer (dossiers partagés en « Lecteur » avec un compte de
// service Google) vers Paperless, via la file d'envoi existante (`ajouterTeleversement`, origine « drive »).
// À chaque passage (60 min) :
//  1. rapprochement (depuis les lignes `televersement`) : les documents des versions terminées sont chaînés
//     (`document.remplace_par`, d1 → d2 → d3), le fichier passe à `envoye` quand sa version courante est terminée ;
//  2. parcours du Drive : pour chaque fichier (les dossiers ne servent qu'à reconstruire le chemin), `decisionFichier`
//     choisit : ignorer, non pris en charge, ou téléverser. `origine_id` = « <drive_id>:<version> » : un téléversement
//     par version, jamais de doublon en cas de rejeu.
// Lecture seule : aucune écriture vers Google. Erreur temporaire (réseau, 5xx, 429, limite de débit) : le passage
// S'ARRÊTE sans rien marquer (une panne ne rend jamais un fichier « en erreur ») et ÉCHOUE avec le message fixe
// « Google Drive injoignable : synchronisation reportée » (jamais une réussite ; arrêt du worker : simple retour) ;
// échec du jeton : l'erreur du jeton est levée telle quelle ; 403/404 sur un fichier : ce fichier
// passe en erreur avec un message fixe (nouvel essai au bout de 24 h ; document Google trop gros : non pris en charge) et les autres continuent. Les écritures d'un fichier (ligne + téléversement)
// forment une transaction. Aucun nom de fichier ni contenu dans les journaux : identifiants et compteurs seulement.
import { and, asc, eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { document, fichierDrive, televersement } from "@/lib/db/schema";
import { ErreurDrive, ErreurJetonDrive, obtenirClientDrive, type ClientDrive } from "@/lib/drive/client";
import { decisionFichier, MIME_DOSSIER, raisonNonPrisEnCharge, type FichierDrive } from "@/lib/drive/decision";
import type { DefinitionTache } from "@/worker/planificateur";
import { ajouterTeleversement } from "@/lib/documents/televersement";

export const NOM_SYNCHRO_DRIVE = "synchro-drive";
export const INTERVALLE_SYNCHRO_DRIVE_MINUTES = 60;
const EXPIRATION_SECONDES = 30 * 60;
const PROFONDEUR_MAX = 30;
const MESSAGE_ACCES_REFUSE = "Google Drive refuse l'accès à ce fichier ou il n'existe plus.";
const MESSAGE_EXPORT_TROP_GROS = "Document Google trop volumineux pour l'export (limite de Google).";
const MESSAGE_ECHEC_DRIVE = "Google Drive n'a pas pu fournir ce fichier.";
const MESSAGE_ECHEC_PAPERLESS = "Paperless n'a pas pu recevoir ce fichier.";
export const MESSAGE_DRIVE_INJOIGNABLE = "Google Drive injoignable : synchronisation reportée";

type Dossier = { nom: string; parent: string | null };

/** Passage interrompu par une panne temporaire de Drive. */
class PanneDrive extends Error {}

/**
 * Rapprochement, à partir des lignes `televersement` elles-mêmes (origine « drive », origine_id « <drive_id>:<version> ») :
 *  - les documents des versions terminées sont chaînés dans l'ordre de création (d1 → d2 → d3) : un seul document
 *    reste « courant » (non remplacé) par fichier Drive ;
 *  - le fichier passe à `envoye` seulement quand le téléversement de SA version courante est terminé et que plus
 *    aucune version antérieure n'est en attente ; si ce téléversement a échoué, le fichier passe en `erreur` (lui aussi
 *    seulement une fois les versions antérieures terminées, pour que leur chaînage soit fait).
 */
async function rapprocher(): Promise<void> {
  const enAttente = await db.select().from(fichierDrive).where(eq(fichierDrive.statut, "a_envoyer"));
  for (const fichier of enAttente) {
    try {
      await db.transaction(async (tx) => {
        const versions = await tx
          .select()
          .from(televersement)
          .where(and(eq(televersement.origine, "drive"), like(televersement.origineId, `${fichier.driveId.replace(/[\\%_]/g, "\\$&")}:%`)))
          .orderBy(asc(televersement.creeAt));
        // Ordre des documents : une seule occurrence par document, la dernière (retour à un contenu déjà connu).
        const ordre: string[] = [];
        for (const v of versions) {
          if (v.statut !== "termine" || !v.documentId) continue;
          const i = ordre.indexOf(v.documentId);
          if (i >= 0) ordre.splice(i, 1);
          ordre.push(v.documentId);
        }
        for (let i = 0; i < ordre.length; i++) {
          await tx.update(document).set({ remplacePar: ordre[i + 1] ?? null }).where(eq(document.id, ordre[i]!));
        }
        const courante = versions.find((v) => v.origineId === `${fichier.driveId}:${fichier.version}`);
        const tousTermines = versions.every((v) => v.statut === "termine" || v.statut === "echec");
        if (courante?.statut === "termine" && courante.documentId && tousTermines) {
          await tx.update(fichierDrive).set({ statut: "envoye", erreur: null, documentId: courante.documentId }).where(eq(fichierDrive.driveId, fichier.driveId));
        } else if (courante?.statut === "echec" && tousTermines) {
          // Comme pour `envoye`, on attend que les versions antérieures soient terminées : sinon le fichier sortirait du
          // rapprochement et une version intermédiaire terminée plus tard resterait « courante » à côté de l'ancienne.
          await tx
            .update(fichierDrive)
            .set({ statut: "erreur", erreur: MESSAGE_ECHEC_PAPERLESS })
            .where(eq(fichierDrive.driveId, fichier.driveId));
        }
      });
    } catch {
      console.error(`[synchro-drive] rapprochement impossible pour le fichier ${fichier.driveId}`);
    }
  }
}

export function creerTacheSynchroDrive(deps: {
  client: () => Promise<ClientDrive | null>;
  maintenant?: () => Date;
}): DefinitionTache {
  const maintenant = deps.maintenant ?? (() => new Date());
  return {
    nom: NOM_SYNCHRO_DRIVE,
    intervalleMinutes: INTERVALLE_SYNCHRO_DRIVE_MINUTES,
    expirationSecondes: EXPIRATION_SECONDES,
    async executer({ signal }) {
      const client = await deps.client();
      if (!client) return; // Drive non configuré : rien à faire

      await rapprocher();
      if (signal.aborted) return;

      const dossiers = new Map<string, Dossier | null>(); // cache du passage ; null = inaccessible (racine)

      /** Chemin « Dossier/Sous-dossier/fichier », reconstruit depuis les parents (dossiers inconnus lus par id). */
      async function chemin(f: FichierDrive): Promise<string> {
        const parties = [f.nom];
        let courant: string | null = f.parents[0] ?? null;
        for (let i = 0; courant && i < PROFONDEUR_MAX; i++) {
          if (!dossiers.has(courant)) {
            let d: Awaited<ReturnType<ClientDrive["lireDossier"]>>;
            try {
              d = await client!.lireDossier(courant, signal);
            } catch (e) {
              if (e instanceof ErreurDrive && e.temporaire) throw new PanneDrive();
              throw e;
            }
            dossiers.set(courant, d ? { nom: d.nom, parent: d.parents[0] ?? null } : null);
          }
          const d = dossiers.get(courant);
          if (!d) break;
          parties.unshift(d.nom);
          courant = d.parent;
        }
        return parties.join("/");
      }

      async function traiter(f: FichierDrive): Promise<void> {
        const [existant] = await db.select().from(fichierDrive).where(eq(fichierDrive.driveId, f.id));
        const m0 = maintenant();
        const decision = decisionFichier(
          f,
          existant
            ? {
                version: existant.version,
                statut: existant.statut,
                // Nouvel essai quotidien seulement pour une erreur de téléchargement (pas celle d'un envoi Paperless).
                erreurAt: existant.televersementId ? null : existant.erreurAt,
              }
            : null,
          m0,
        );
        const m = maintenant();
        const commun = {
          nom: f.nom,
          chemin: await chemin(f),
          typeMime: f.typeMime,
          md5: f.md5,
          version: f.version,
          modifieAt: f.modifieAt,
          taille: f.taille,
          vuAt: m,
        };
        const enregistrer = (tx: Pick<typeof db, "insert">, extra: Partial<typeof fichierDrive.$inferInsert>) =>
          tx
            .insert(fichierDrive)
            .values({ driveId: f.id, statut: "a_envoyer", ...commun, ...extra })
            .onConflictDoUpdate({ target: fichierDrive.driveId, set: { ...commun, ...extra } });

        if (decision === "ignorer") {
          // Même version : on rafraîchit seulement nom, chemin (déplacement possible) et date de passage.
          await db
            .update(fichierDrive)
            .set({ nom: commun.nom, chemin: commun.chemin, vuAt: m })
            .where(eq(fichierDrive.driveId, f.id));
          return;
        }
        if (decision === "non_pris_en_charge") {
          await enregistrer(db, { statut: "non_pris_en_charge", erreur: raisonNonPrisEnCharge(f), televersementId: null, erreurAt: null });
          return;
        }
        let telechargement: Awaited<ReturnType<ClientDrive["telecharger"]>>;
        try {
          telechargement = await client!.telecharger(f, signal);
        } catch (e) {
          // Échec du jeton ou panne temporaire (réseau, 5xx, 429, limite de débit) : on arrête, rien n'est marqué.
          if (!(e instanceof ErreurDrive) || e instanceof ErreurJetonDrive || e.temporaire) throw e instanceof ErreurJetonDrive ? e : new PanneDrive();
          // Le fichier est en cause : `televersementId` est remis à null (la version précédente reste dans Paperless).
          const base = { televersementId: null, erreurAt: m };
          if (e.raison === "exportSizeLimitExceeded") {
            await enregistrer(db, { ...base, statut: "non_pris_en_charge", erreur: MESSAGE_EXPORT_TROP_GROS, erreurAt: null });
          } else if (e.statut === 403 || e.statut === 404) {
            await enregistrer(db, { ...base, statut: "erreur", erreur: MESSAGE_ACCES_REFUSE });
          } else {
            await enregistrer(db, { ...base, statut: "erreur", erreur: MESSAGE_ECHEC_DRIVE });
          }
          return;
        }
        if (signal.aborted) return;
        await db.transaction(async (tx) => {
          const televersementId = await ajouterTeleversement(
            { origine: "drive", origineId: `${f.id}:${f.version}`, nom: telechargement.nom, typeMime: telechargement.type, contenu: telechargement.contenu },
            tx,
          );
          // `document_id` n'est pas touché : il désigne toujours la version actuellement dans Paperless.
          await enregistrer(tx, { statut: "a_envoyer", erreur: null, erreurAt: null, televersementId });
        });
      }

      let vus = 0;
      try {
        for await (const f of client.listerFichiers(signal)) {
          if (signal.aborted) return;
          if (f.typeMime === MIME_DOSSIER) {
            dossiers.set(f.id, { nom: f.nom, parent: f.parents[0] ?? null });
            continue;
          }
          try {
            await traiter(f);
            vus++;
          } catch (e) {
            if (e instanceof PanneDrive || e instanceof ErreurDrive) throw e;
            console.error(`[synchro-drive] écriture impossible pour le fichier ${f.id}`);
          }
        }
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof PanneDrive || (e instanceof ErreurDrive && e.temporaire)) {
          console.error(`[synchro-drive] Drive indisponible ; passage interrompu après ${vus} fichier(s), reprise au prochain passage`);
          // Une panne n'est jamais une réussite : le passage échoue avec un message fixe (visible dans derniere_erreur).
          throw new Error(MESSAGE_DRIVE_INJOIGNABLE);
        }
        throw e; // refus d'accès à la liste, clé illisible… : erreur visible (reprise pg-boss), message sans secret
      }
    },
  };
}

/** Tâche enregistrée dans le worker : client Drive construit depuis le secret `drive.compte_service`. */
export const synchroDrive = creerTacheSynchroDrive({ client: obtenirClientDrive });
