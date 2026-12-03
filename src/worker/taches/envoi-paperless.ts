// Tâche « envoi-paperless » : file d'envoi unique vers Paperless-ngx. Tout fichier (pièce jointe, Drive, dépôt) y est
// déposé par `ajouterTeleversement` (src/lib/documents/televersement.ts). À chaque passage (2 min) la tâche :
//  1. interroge les téléversements `en_cours` : réussite ou doublon → ligne `document` (upsert sur paperless_id),
//     téléversement `termine` (contenu effacé), pièce jointe `envoyee` ; tâche en échec côté Paperless → retour à
//     `a_envoyer` avec un essai de plus (`echec` au 10e) ; tâche que Paperless a encore en file ou en lecture → on
//     ATTEND, sans renvoi ni essai (renvoyer un fichier déjà en file ne fait qu'allonger la file) ; tâche inconnue
//     de Paperless depuis plus d'une heure (perdue), ou connue mais pas finie après 24 h (bloquée) → retour à
//     `a_envoyer` avec un essai de plus : rien ne reste bloqué en silence ;
//  2. envoie des téléversements `a_envoyer` dans la limite des places libres : jamais plus de 20 fichiers en attente
//     chez Paperless à la fois (contre-pression). Tant qu'il n'a pas rendu les précédents, rien de nouveau ne part :
//     c'est son rythme de lecture qui règle celui des envois. Refus définitif de Paperless (autre 4xx) → `echec`
//     (contenu conservé pour une reprise manuelle). Le contenu (jusqu'à 100 Mo) n'est lu qu'au moment d'envoyer CET
//     élément : les listes du passage ne le chargent jamais.
//  Un passage fait plusieurs tours (interroger puis remplir), espacés d'une courte pause : quand Paperless rend vite
//  (doublon refusé en quelques millisecondes), les places libérées sont réutilisées sans attendre 2 minutes. Un
//  fichier revenu en file pendant un passage attend le passage suivant.
// Règle R8 : une panne (réseau, 5xx, 429, délai) ou une erreur d'autorisation (401/403) n'est jamais un échec du
// fichier : l'élément garde son état, seul `erreur` est renseignée, et le passage S'ARRÊTE (on ne martèle pas le NAS)
// puis ÉCHOUE avec un message fixe (« Paperless injoignable : envoi reporté » ou « Paperless refuse l'accès :
// vérifier la configuration ») : une panne n'est jamais enregistrée comme une réussite. Arrêt du worker : simple retour.
// `essais` et le plafond de 10 ne comptent que les cas où Paperless a réellement répondu sur le fond, et les erreurs
// inattendues (bogue, donnée imprévue) : celles-ci sont journalisées (identifiant seul), comptent un essai pour CET
// élément et le passage continue, pour qu'un élément empoisonné ne bloque jamais la file (triée par ancienneté).
// Chaque écriture d'élément est isolée : une erreur de base sur un élément est journalisée (identifiant seul) et
// les autres continuent. Idempotente : un envoi dont l'enregistrement échoue est rejoué (Paperless : doublon).
// Aucun nom de fichier ni contenu dans les journaux ou les messages d'erreur : uniquement des textes fixes.
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { document, pieceJointe, televersement } from "@/lib/db/schema";
import { ErreurPaperless, type ClientPaperless } from "@/lib/paperless/client";
import { resumerErreur } from "@/lib/resume-erreur";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_ENVOI_PAPERLESS = "envoi-paperless";
export const INTERVALLE_ENVOI_PAPERLESS_MINUTES = 2;
/** Contre-pression : nombre maximal de fichiers en attente chez Paperless (statut `en_cours`) à un instant donné. */
export const EN_COURS_MAX = 20;
const INTERROGATIONS_MAX_PAR_PASSAGE = 100;
const ESSAIS_MAX = 10;
/** Tâche inconnue de Paperless : au-delà d'une heure, elle est considérée comme perdue et le fichier est renvoyé. */
const DELAI_TACHE_INCONNUE_MS = 60 * 60_000;
/** Tâche connue de Paperless mais jamais finie : au-delà de 24 h, elle est considérée comme bloquée. */
const DELAI_TACHE_CONNUE_MS = 24 * 60 * 60_000;
export const MESSAGE_PAPERLESS_INJOIGNABLE = "Paperless injoignable : envoi reporté";
export const MESSAGE_PAPERLESS_ACCES_REFUSE = "Paperless refuse l'accès : vérifier la configuration";
const MESSAGE_ERREUR_INATTENDUE = "Erreur inattendue pendant l'envoi ; nouvel essai prévu.";

/** Ligne de la file telle que listée par un passage : tout sauf le contenu, lu à part juste avant l'envoi. */
const colonnesSansContenu = {
  id: televersement.id,
  origine: televersement.origine,
  origineId: televersement.origineId,
  nom: televersement.nom,
  typeMime: televersement.typeMime,
  tachePaperless: televersement.tachePaperless,
  dateDocument: televersement.dateDocument,
  statut: televersement.statut,
  essais: televersement.essais,
  majAt: televersement.majAt,
};
type Ligne = { [K in keyof typeof colonnesSansContenu]: (typeof televersement.$inferSelect)[K] };

/** Pourquoi un passage s'arrête avant la fin : arrêt du worker, panne de Paperless ou accès refusé (401/403). */
type Arret = "interrompu" | "panne" | "acces_refuse";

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
      .values({ paperlessId, titre: t.nom, typeMime: t.typeMime, origine: t.origine, dateDocument: t.dateDocument })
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
function estPanne(e: ErreurPaperless): boolean {
  return e.temporaire || e.statut === 401 || e.statut === 403;
}

const estAccesRefuse = (e: ErreurPaperless) => e.statut === 401 || e.statut === 403;

function messagePanne(e: ErreurPaperless): string {
  if (estAccesRefuse(e)) return "Paperless refuse l'accès : vérifier la configuration.";
  return "Paperless est injoignable ou occupé ; nouvel essai prévu.";
}

/**
 * Erreur qui n'est pas une réponse de Paperless (bogue, donnée imprévue) : journalisée avec l'identifiant seul, un
 * essai compté pour cet élément (`echec` au 10e), et le passage continue.
 */
async function traiterInattendue(t: Ligne, e: unknown, m: Date, depuis: Depuis): Promise<void> {
  console.error(`[envoi-paperless] erreur inattendue pour le téléversement ${t.id} : ${resumerErreur(e)}`);
  await ecrireSansPropager(t, () => reessayerPlusTard(t, MESSAGE_ERREUR_INATTENDUE, m, depuis));
}

/** Exécute une écriture d'un élément ; une erreur de base est journalisée (identifiant seul) sans arrêter les autres. */
async function ecrireSansPropager(t: Ligne, ecriture: () => Promise<void>): Promise<void> {
  try {
    await ecriture();
  } catch {
    console.error(`[envoi-paperless] écriture impossible pour le téléversement ${t.id}`);
  }
}

/** Interroge Paperless pour un téléversement en cours. Renvoie la raison d'arrêter le passage, ou null. */
async function interroger(t: Ligne, client: ClientPaperless, m: Date, signal: AbortSignal): Promise<Arret | null> {
  const attente = m.getTime() - t.majAt.getTime();
  let etat: Awaited<ReturnType<ClientPaperless["etatTeleversement"]>>;
  try {
    etat = await client.etatTeleversement(t.tachePaperless ?? "", signal);
  } catch (e) {
    if (signal.aborted) return "interrompu";
    if (!(e instanceof ErreurPaperless)) {
      await traiterInattendue(t, e, m, "en_cours");
      return null;
    }
    if (estPanne(e)) {
      await ecrireSansPropager(t, () => noterPanne(t, messagePanne(e), "en_cours"));
      return estAccesRefuse(e) ? "acces_refuse" : "panne"; // on ne martèle pas le NAS
    }
    await ecrireSansPropager(t, () => echouer(t, "Paperless a refusé la demande.", m, "en_cours"));
    return null;
  }
  if (signal.aborted) return "interrompu";
  if (etat.etat === "reussi" || etat.etat === "doublon") {
    const documentId = etat.documentId;
    await ecrireSansPropager(t, () => terminer(t, documentId, m));
  } else if (etat.etat === "echec") {
    await ecrireSansPropager(t, () => reessayerPlusTard(t, "Paperless n'a pas pu traiter le fichier.", m, "en_cours"));
  } else if (etat.etat === "inconnue" && attente > DELAI_TACHE_INCONNUE_MS) {
    // Paperless ne connaît pas cette tâche depuis plus d'une heure : elle est perdue, on renvoie le fichier.
    await ecrireSansPropager(t, () => reessayerPlusTard(t, "Paperless a perdu la trace du fichier ; nouvel envoi prévu.", m, "en_cours"));
  } else if (etat.etat === "en_cours" && attente > DELAI_TACHE_CONNUE_MS) {
    // Paperless a la tâche mais ne la finit pas depuis 24 h : elle est bloquée, on renvoie le fichier.
    await ecrireSansPropager(t, () => reessayerPlusTard(t, "Paperless n'a pas terminé le traitement en 24 heures.", m, "en_cours"));
  }
  // Sinon (en file ou en lecture chez Paperless, ou inconnue depuis peu) : on attend le prochain passage.
  return null;
}

/** Contenu d'un téléversement encore `a_envoyer` (lu juste avant l'envoi) ; `undefined` s'il n'est plus en file. */
async function lireContenu(id: string): Promise<Buffer | null | undefined> {
  const [l] = await db
    .select({ contenu: televersement.contenu })
    .from(televersement)
    .where(and(eq(televersement.id, id), eq(televersement.statut, "a_envoyer")));
  return l ? l.contenu : undefined;
}

/** Envoie un téléversement. Renvoie la raison d'arrêter le passage, ou null. */
async function envoyer(t: Ligne, client: ClientPaperless, m: Date, signal: AbortSignal): Promise<Arret | null> {
  let uuid: string;
  try {
    const contenu = await lireContenu(t.id);
    if (contenu === undefined) return null; // traité entre-temps par un autre passage
    if (!contenu) {
      await ecrireSansPropager(t, () => echouer(t, "Contenu du fichier absent.", m, "a_envoyer"));
      return null;
    }
    uuid = await client.televerser({ nom: t.nom, type: t.typeMime, contenu, creeLe: t.dateDocument ?? undefined }, signal);
  } catch (e) {
    if (signal.aborted) return "interrompu";
    if (!(e instanceof ErreurPaperless)) {
      await traiterInattendue(t, e, m, "a_envoyer");
      return null;
    }
    if (estPanne(e)) {
      await ecrireSansPropager(t, () => noterPanne(t, messagePanne(e), "a_envoyer"));
      return estAccesRefuse(e) ? "acces_refuse" : "panne";
    }
    await ecrireSansPropager(t, () => echouer(t, "Paperless a refusé le fichier.", m, "a_envoyer"));
    return null;
  }
  if (signal.aborted) return "interrompu";
  await ecrireSansPropager(t, async () => {
    await db
      .update(televersement)
      .set({ statut: "en_cours", tachePaperless: uuid, erreur: null, majAt: m })
      .where(etatAttendu(t, "a_envoyer"));
  });
  return null;
}

/** Pause interruptible : se termine à l'échéance ou dès l'arrêt du worker. */
function attendreOuArret(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const fin = () => {
      clearTimeout(minuteur);
      signal.removeEventListener("abort", fin);
      resolve();
    };
    const minuteur = setTimeout(fin, ms);
    signal.addEventListener("abort", fin, { once: true });
  });
}

/**
 * Tours d'un passage. Un tour = interroger ce qui attend chez Paperless, puis remplir les places libres. Avec un seul
 * tour, le débit est plafonné à 20 fichiers par passage (600 par heure), même quand Paperless répond en quelques
 * millisecondes (doublon). Avec plusieurs tours séparés d'une courte pause, les places rendues sont réutilisées tout
 * de suite ; le plafond de 20 fichiers en attente chez Paperless, lui, ne bouge pas.
 */
export type ToursEnvoi = {
  nombreMax: number;
  pauseMs: number;
  /** Pause injectable (tests). */
  attendre?: (ms: number, signal: AbortSignal) => Promise<void>;
};

/** Réglage de production : jusqu'à 18 tours espacés de 5 s, soit un passage d'environ 90 s (intervalle : 2 min). */
export const TOURS_PRODUCTION: ToursEnvoi = { nombreMax: 18, pauseMs: 5_000 };

export function creerTacheEnvoiPaperless(deps: {
  client: () => Promise<ClientPaperless | null>;
  /** Horloge injectable (tests). */
  maintenant?: () => Date;
  /** Tours par passage ; par défaut un seul. */
  tours?: ToursEnvoi;
}): DefinitionTache {
  const maintenant = deps.maintenant ?? (() => new Date());
  const nombreMax = Math.max(1, deps.tours?.nombreMax ?? 1);
  const pauseMs = deps.tours?.pauseMs ?? 0;
  const attendre = deps.tours?.attendre ?? attendreOuArret;
  return {
    nom: NOM_ENVOI_PAPERLESS,
    intervalleMinutes: INTERVALLE_ENVOI_PAPERLESS_MINUTES,
    async executer({ signal }) {
      const client = await deps.client();
      if (!client) return; // Paperless non configuré : rien à faire

      // Fichiers passés chez Paperless pendant CE passage (interrogés ou envoyés). Un tel fichier, s'il revient en
      // file (échec de lecture, tâche perdue), attend le passage suivant : jamais deux envois du même fichier dans
      // un passage, donc jamais plus d'un essai consommé par passage.
      const dejaChezPaperless = new Set<string>();
      let arret: Arret | null = null;

      for (let tour = 0; tour < nombreMax && !arret; tour++) {
        if (tour > 0) {
          await attendre(pauseMs, signal);
          if (signal.aborted) return;
        }
        // 1. Interroger ce qui attend chez Paperless (sans charger le contenu).
        const enCours = await db
          .select(colonnesSansContenu)
          .from(televersement)
          .where(eq(televersement.statut, "en_cours"))
          .orderBy(asc(televersement.majAt))
          .limit(INTERROGATIONS_MAX_PAR_PASSAGE);
        for (const t of enCours) {
          if (signal.aborted) return;
          dejaChezPaperless.add(t.id);
          // `maintenant` est lu à chaque élément : les appels externes peuvent être longs.
          arret = await interroger(t, client, maintenant(), signal);
          if (arret) break;
        }
        if (arret) break;

        // 2. Contre-pression : on compte ce qui attend encore chez Paperless APRÈS les interrogations, et on ne
        //    remplit que les places libres. Tant que Paperless n'a rien rendu, rien de nouveau ne part.
        const [compte] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(televersement)
          .where(eq(televersement.statut, "en_cours"));
        const enAttente = compte?.n ?? 0;
        const placesLibres = Math.max(0, EN_COURS_MAX - enAttente);

        // 3. Remplir les places libres, par ancienneté, en sautant les fichiers déjà passés chez Paperless ce passage
        //    (d'où la marge sur la limite : ils sont en tête de liste).
        let envoyes = 0;
        if (placesLibres > 0) {
          const candidats = await db
            .select(colonnesSansContenu)
            .from(televersement)
            .where(eq(televersement.statut, "a_envoyer"))
            .orderBy(asc(televersement.creeAt))
            .limit(placesLibres + dejaChezPaperless.size);
          for (const t of candidats.filter((c) => !dejaChezPaperless.has(c.id)).slice(0, placesLibres)) {
            if (signal.aborted) return;
            dejaChezPaperless.add(t.id);
            arret = await envoyer(t, client, maintenant(), signal);
            if (arret) break;
            envoyes++;
          }
        }
        // Plus rien chez Paperless et rien de nouveau à lui donner : le passage est fini.
        if (enAttente === 0 && envoyes === 0) break;
      }

      // Une panne n'est jamais une réussite : le passage échoue avec un message fixe (visible dans derniere_erreur).
      if (signal.aborted || arret === "interrompu") return;
      if (arret === "acces_refuse") throw new Error(MESSAGE_PAPERLESS_ACCES_REFUSE);
      if (arret === "panne") throw new Error(MESSAGE_PAPERLESS_INJOIGNABLE);
    },
  };
}
