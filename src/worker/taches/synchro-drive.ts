// Tâche « synchro-drive » : copie à sens unique du Drive du foyer (dossiers partagés en « Lecteur » avec un compte de
// service Google) vers Paperless, via la file d'envoi existante (`ajouterTeleversement`, origine « drive »).
// À chaque passage (60 min) :
//  1. rapprochement : un téléversement Drive terminé fixe `fichier_drive.document_id` et marque le document de la
//     version précédente comme remplacé (`document.remplace_par`) ; un téléversement en échec met le fichier en erreur ;
//  2. parcours du Drive : pour chaque fichier (les dossiers ne servent qu'à reconstruire le chemin), `decisionFichier`
//     choisit : ignorer, non pris en charge, ou téléverser. `origine_id` = « <drive_id>:<version> » : un téléversement
//     par version, jamais de doublon en cas de rejeu.
// Lecture seule : aucune écriture vers Google. Erreur de téléchargement temporaire (réseau, 5xx, 429) : le passage
// S'ARRÊTE sans rien marquer (une panne ne rend jamais un fichier « en erreur ») ; 403/404 sur un fichier : ce fichier
// passe en erreur avec un message fixe et les autres continuent. Les écritures d'un fichier (ligne + téléversement)
// forment une transaction. Aucun nom de fichier ni contenu dans les journaux : identifiants et compteurs seulement.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { document, fichierDrive, televersement } from "@/lib/db/schema";
import { ErreurDrive, obtenirClientDrive, type ClientDrive } from "@/lib/drive/client";
import { decisionFichier, MIME_DOSSIER, type FichierDrive } from "@/lib/drive/decision";
import type { DefinitionTache } from "@/worker/planificateur";
import { ajouterTeleversement } from "@/worker/taches/envoi-paperless";

export const NOM_SYNCHRO_DRIVE = "synchro-drive";
export const INTERVALLE_SYNCHRO_DRIVE_MINUTES = 60;
const EXPIRATION_SECONDES = 30 * 60;
const PROFONDEUR_MAX = 30;
const MESSAGE_ACCES_REFUSE = "Google Drive refuse l'accès à ce fichier ou il n'existe plus.";
const MESSAGE_ECHEC_PAPERLESS = "Paperless n'a pas pu recevoir ce fichier.";

type Dossier = { nom: string; parent: string | null };

/** Passage interrompu par une panne temporaire de Drive. */
class PanneDrive extends Error {}

/** Rapprochement : répercute l'issue des téléversements Drive sur `fichier_drive` et sur `document.remplace_par`. */
async function rapprocher(): Promise<void> {
  const lignes = await db
    .select({
      driveId: fichierDrive.driveId,
      ancienDocument: fichierDrive.documentId,
      statutTeleversement: televersement.statut,
      nouveauDocument: televersement.documentId,
    })
    .from(fichierDrive)
    .innerJoin(televersement, eq(televersement.id, fichierDrive.televersementId))
    .where(and(inArray(fichierDrive.statut, ["a_envoyer", "erreur"]), inArray(televersement.statut, ["termine", "echec"])));
  for (const l of lignes) {
    try {
      await db.transaction(async (tx) => {
        if (l.statutTeleversement === "termine" && l.nouveauDocument) {
          if (l.ancienDocument && l.ancienDocument !== l.nouveauDocument) {
            await tx.update(document).set({ remplacePar: l.nouveauDocument }).where(eq(document.id, l.ancienDocument));
          }
          await tx
            .update(fichierDrive)
            .set({ statut: "envoye", erreur: null, documentId: l.nouveauDocument })
            .where(eq(fichierDrive.driveId, l.driveId));
        } else if (l.statutTeleversement === "echec") {
          await tx
            .update(fichierDrive)
            .set({ statut: "erreur", erreur: MESSAGE_ECHEC_PAPERLESS })
            .where(and(eq(fichierDrive.driveId, l.driveId), eq(fichierDrive.statut, "a_envoyer")));
        }
      });
    } catch {
      console.error(`[synchro-drive] rapprochement impossible pour le fichier ${l.driveId}`);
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
              if (e instanceof ErreurDrive) throw new PanneDrive();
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
        const decision = decisionFichier(f, existant ?? null);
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
          await enregistrer(db, { statut: "non_pris_en_charge", erreur: null });
          return;
        }
        let telechargement: Awaited<ReturnType<ClientDrive["telecharger"]>>;
        try {
          telechargement = await client!.telecharger(f, signal);
        } catch (e) {
          if (e instanceof ErreurDrive && !e.temporaire) {
            await enregistrer(db, { statut: "erreur", erreur: MESSAGE_ACCES_REFUSE });
            return;
          }
          throw new PanneDrive();
        }
        if (signal.aborted) return;
        await db.transaction(async (tx) => {
          const televersementId = await ajouterTeleversement(
            { origine: "drive", origineId: `${f.id}:${f.version}`, nom: telechargement.nom, typeMime: telechargement.type, contenu: telechargement.contenu },
            tx,
          );
          // `document_id` n'est pas touché : il désigne toujours la version actuellement dans Paperless.
          await enregistrer(tx, { statut: "a_envoyer", erreur: null, televersementId });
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
            if (e instanceof PanneDrive) throw e;
            console.error(`[synchro-drive] écriture impossible pour le fichier ${f.id}`);
          }
        }
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof PanneDrive || (e instanceof ErreurDrive && e.temporaire)) {
          console.error(`[synchro-drive] Drive indisponible ; passage interrompu après ${vus} fichier(s), reprise au prochain passage`);
          return;
        }
        throw e; // refus d'accès à la liste, clé illisible… : erreur visible (reprise pg-boss), message sans secret
      }
    },
  };
}

/** Tâche enregistrée dans le worker : client Drive construit depuis le secret `drive.compte_service`. */
export const synchroDrive = creerTacheSynchroDrive({ client: obtenirClientDrive });
