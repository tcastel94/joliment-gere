// Tâche « envoi-paperless » : file d'envoi unique vers Paperless-ngx. Tout fichier (pièce jointe, Drive, dépôt) y est
// déposé par `ajouterTeleversement`. À chaque passage (2 min) la tâche :
//  1. interroge les téléversements `en_cours` : réussite ou doublon → ligne `document` (upsert sur paperless_id),
//     téléversement `termine` (contenu effacé), pièce jointe `envoyee` ; tâche en échec côté Paperless → retour à
//     `a_envoyer` avec un essai de plus (`echec` au 10e) ; toujours en cours depuis plus d'une heure (y compris
//     tâche inconnue de Paperless) → même retour, rien ne reste bloqué en silence ;
//  2. envoie jusqu'à 20 téléversements `a_envoyer` : refus définitif de Paperless (autre 4xx) → `echec` (contenu
//     conservé pour une reprise manuelle).
// Règle R8 : une panne (réseau, 5xx, 429, délai) ou une erreur d'autorisation (401/403) n'est jamais un échec du
// fichier : l'élément garde son état, seul `erreur` est renseignée, et le passage S'ARRÊTE (on ne martèle pas le NAS).
// `essais` et le plafond de 10 ne comptent que les cas où Paperless a réellement répondu sur le fond.
// Chaque écriture d'élément est isolée : une erreur de base sur un élément est journalisée (identifiant seul) et
// les autres continuent. Idempotente : un envoi dont l'enregistrement échoue est rejoué (Paperless : doublon).
// Aucun nom de fichier ni contenu dans les journaux ou les messages d'erreur : uniquement des textes fixes.
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { document, pieceJointe, televersement } from "@/lib/db/schema";
import { ErreurPaperless, type ClientPaperless } from "@/lib/paperless/client";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_ENVOI_PAPERLESS = "envoi-paperless";
export const INTERVALLE_ENVOI_PAPERLESS_MINUTES = 2;
const ENVOIS_MAX_PAR_PASSAGE = 20;
const INTERROGATIONS_MAX_PAR_PASSAGE = 100;
const ESSAIS_MAX = 10;
const DELAI_EN_COURS_MAX_MS = 60 * 60_000;

type Origine = "piece_jointe" | "drive" | "depot";
type Executeur = Pick<typeof db, "insert" | "update" | "select">;

/**
 * Dépose un fichier dans la file d'envoi. Upsert sur (origine, origine_id) : un second appel pour la même source
 * ne change rien et renvoie l'id existant. Renvoie l'id du téléversement.
 */
export async function ajouterTeleversement(
  t: { origine: Origine; origineId: string; nom: string; typeMime: string; contenu: Buffer; creePar?: string },
  tx: Executeur = db,
): Promise<string> {
  const [ligne] = await tx
    .insert(televersement)
    .values({ origine: t.origine, origineId: t.origineId, nom: t.nom, typeMime: t.typeMime, contenu: t.contenu, creePar: t.creePar })
    .onConflictDoUpdate({
      target: [televersement.origine, televersement.origineId],
      set: { origine: sql`excluded.origine` }, // sans effet : on garde la ligne existante, mais on récupère son id
    })
    .returning({ id: televersement.id });
  return ligne!.id;
}

type Ligne = typeof televersement.$inferSelect;

/** Paperless a accepté le fichier : document, téléversement terminé et pièce jointe, en une transaction. */
async function terminer(t: Ligne, paperlessId: number, m: Date): Promise<void> {
  await db.transaction(async (tx) => {
    // Le garde sur le statut évite de finaliser deux fois si une autre exécution est passée entre-temps.
    const [encore] = await tx
      .select({ id: televersement.id })
      .from(televersement)
      .where(and(eq(televersement.id, t.id), eq(televersement.statut, "en_cours")))
      .for("update");
    if (!encore) return;
    await tx
      .insert(document)
      .values({ paperlessId, titre: t.nom, typeMime: t.typeMime, origine: t.origine })
      .onConflictDoNothing({ target: document.paperlessId });
    const [doc] = await tx.select({ id: document.id }).from(document).where(eq(document.paperlessId, paperlessId));
    await tx
      .update(televersement)
      .set({ statut: "termine", contenu: null, documentId: doc!.id, erreur: null, majAt: m })
      .where(eq(televersement.id, t.id));
    if (t.origine === "piece_jointe") {
      await tx
        .update(pieceJointe)
        .set({ statut: "envoyee", contenu: null, televersementId: t.id })
        .where(eq(pieceJointe.id, sql`${t.origineId}::uuid`));
    }
  });
}

type Depuis = "a_envoyer" | "en_cours";

/** Écriture gardée : ne touche la ligne que si elle est encore dans l'état attendu (pas de course entre passages). */
function etatAttendu(t: Ligne, depuis: Depuis) {
  return and(eq(televersement.id, t.id), eq(televersement.statut, depuis));
}

/** Échec définitif (ou essais épuisés) : on garde le contenu pour permettre une reprise manuelle. */
async function echouer(t: Ligne, message: string, m: Date, depuis: Depuis): Promise<void> {
  await db
    .update(televersement)
    .set({ statut: "echec", essais: t.essais + 1, erreur: message, majAt: m })
    .where(etatAttendu(t, depuis));
}

/** Paperless a répondu par un échec : retour à `a_envoyer` avec un essai de plus (ou `echec` au 10e). */
async function reessayerPlusTard(t: Ligne, message: string, m: Date, depuis: Depuis): Promise<void> {
  if (t.essais + 1 >= ESSAIS_MAX) return echouer(t, message, m, depuis);
  await db
    .update(televersement)
    .set({ statut: "a_envoyer", tachePaperless: null, essais: t.essais + 1, erreur: message, majAt: m })
    .where(etatAttendu(t, depuis));
}

/** Paperless n'a pas répondu (panne, autorisation) : on note seulement le message ; ni essai, ni changement d'état. */
async function noterPanne(t: Ligne, message: string, depuis: Depuis): Promise<void> {
  await db.update(televersement).set({ erreur: message }).where(etatAttendu(t, depuis));
}

/** Panne ou problème d'autorisation (401/403) : Paperless n'a pas pu répondre sur le fond. */
function estPanne(e: unknown): boolean {
  if (!(e instanceof ErreurPaperless)) return true; // erreur inattendue : prudence, on ne compte pas d'essai
  return e.temporaire || e.statut === 401 || e.statut === 403;
}

function messagePanne(e: unknown): string {
  if (e instanceof ErreurPaperless && (e.statut === 401 || e.statut === 403)) {
    return "Paperless refuse l'accès : vérifier la configuration.";
  }
  return "Paperless est injoignable ou occupé ; nouvel essai prévu.";
}

/** Exécute une écriture d'un élément ; une erreur de base est journalisée (identifiant seul) sans arrêter les autres. */
async function ecrireSansPropager(t: Ligne, ecriture: () => Promise<void>): Promise<void> {
  try {
    await ecriture();
  } catch {
    console.error(`[envoi-paperless] écriture impossible pour le téléversement ${t.id}`);
  }
}

/** Interroge Paperless pour un téléversement en cours. Renvoie `true` si le passage doit s'arrêter (panne). */
async function interroger(t: Ligne, client: ClientPaperless, m: Date, signal: AbortSignal): Promise<boolean> {
  const expire = m.getTime() - t.majAt.getTime() > DELAI_EN_COURS_MAX_MS;
  let etat: Awaited<ReturnType<ClientPaperless["etatTeleversement"]>>;
  try {
    etat = await client.etatTeleversement(t.tachePaperless ?? "", signal);
  } catch (e) {
    if (signal.aborted) return true;
    if (estPanne(e)) {
      await ecrireSansPropager(t, () => noterPanne(t, messagePanne(e), "en_cours"));
      return true; // on ne martèle pas le NAS
    }
    await ecrireSansPropager(t, () => echouer(t, "Paperless a refusé la demande.", m, "en_cours"));
    return false;
  }
  if (signal.aborted) return true;
  if (etat.etat === "reussi" || etat.etat === "doublon") {
    const documentId = etat.documentId;
    await ecrireSansPropager(t, () => terminer(t, documentId, m));
  } else if (etat.etat === "echec") {
    await ecrireSansPropager(t, () => reessayerPlusTard(t, "Paperless n'a pas pu traiter le fichier.", m, "en_cours"));
  } else if (expire) {
    // Paperless répond « en cours » (ou ne connaît plus la tâche) depuis plus d'une heure : on renvoie le fichier.
    await ecrireSansPropager(t, () => reessayerPlusTard(t, "Paperless n'a pas terminé le traitement dans l'heure.", m, "en_cours"));
  }
  return false;
}

/** Envoie un téléversement. Renvoie `true` si le passage doit s'arrêter (panne). */
async function envoyer(t: Ligne, client: ClientPaperless, m: Date, signal: AbortSignal): Promise<boolean> {
  if (!t.contenu) {
    await ecrireSansPropager(t, () => echouer(t, "Contenu du fichier absent.", m, "a_envoyer"));
    return false;
  }
  let uuid: string;
  try {
    uuid = await client.televerser({ nom: t.nom, type: t.typeMime, contenu: t.contenu }, signal);
  } catch (e) {
    if (signal.aborted) return true;
    if (estPanne(e)) {
      await ecrireSansPropager(t, () => noterPanne(t, messagePanne(e), "a_envoyer"));
      return true;
    }
    await ecrireSansPropager(t, () => echouer(t, "Paperless a refusé le fichier.", m, "a_envoyer"));
    return false;
  }
  if (signal.aborted) return true;
  await ecrireSansPropager(t, async () => {
    await db
      .update(televersement)
      .set({ statut: "en_cours", tachePaperless: uuid, erreur: null, majAt: m })
      .where(etatAttendu(t, "a_envoyer"));
  });
  return false;
}

export function creerTacheEnvoiPaperless(deps: {
  client: () => Promise<ClientPaperless | null>;
  /** Horloge injectable (tests). */
  maintenant?: () => Date;
}): DefinitionTache {
  const maintenant = deps.maintenant ?? (() => new Date());
  return {
    nom: NOM_ENVOI_PAPERLESS,
    intervalleMinutes: INTERVALLE_ENVOI_PAPERLESS_MINUTES,
    async executer({ signal }) {
      const client = await deps.client();
      if (!client) return; // Paperless non configuré : rien à faire

      // Liste établie avant les interrogations : un élément remis en file ce passage attend le suivant.
      const aEnvoyer = await db
        .select()
        .from(televersement)
        .where(eq(televersement.statut, "a_envoyer"))
        .orderBy(asc(televersement.creeAt))
        .limit(ENVOIS_MAX_PAR_PASSAGE);
      const enCours = await db
        .select()
        .from(televersement)
        .where(eq(televersement.statut, "en_cours"))
        .orderBy(asc(televersement.majAt))
        .limit(INTERROGATIONS_MAX_PAR_PASSAGE);
      for (const t of enCours) {
        if (signal.aborted) return;
        // `maintenant` est lu à chaque élément : les appels externes peuvent être longs.
        if (await interroger(t, client, maintenant(), signal)) return;
      }

      for (const t of aEnvoyer) {
        if (signal.aborted) return;
        if (await envoyer(t, client, maintenant(), signal)) return;
      }
    },
  };
}
