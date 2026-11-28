// Tâche « envoi-paperless » : file d'envoi unique vers Paperless-ngx. Tout fichier (pièce jointe, Drive, dépôt) y est
// déposé par `ajouterTeleversement`. À chaque passage (2 min) la tâche :
//  1. interroge les téléversements `en_cours` : réussite ou doublon → ligne `document` (upsert sur paperless_id),
//     téléversement `termine` (contenu effacé), pièce jointe `envoyee` ; échec de Paperless → `echec` ;
//     toujours en cours depuis plus d'une heure (y compris tâche inconnue de Paperless) → retour à `a_envoyer`
//     avec un essai de plus : rien ne reste bloqué en silence ;
//  2. envoie jusqu'à 20 téléversements `a_envoyer` : erreur temporaire → reste `a_envoyer` (essais + 1), erreur
//     définitive ou 10e essai → `echec` (le contenu est conservé pour une reprise manuelle).
// Chaque élément a sa propre petite transaction (un appel externe par élément) : la panne d'un élément n'arrête pas
// les autres. Idempotente : un envoi dont l'enregistrement échoue est rejoué et Paperless le signale comme doublon.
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

/** Échec définitif (ou essais épuisés) : on garde le contenu pour permettre une reprise manuelle. */
async function echouer(t: Ligne, message: string, m: Date): Promise<void> {
  await db
    .update(televersement)
    .set({ statut: "echec", essais: t.essais + 1, erreur: message, majAt: m })
    .where(eq(televersement.id, t.id));
}

/** Retour à `a_envoyer` avec un essai de plus (ou `echec` au 10e). */
async function reessayerPlusTard(t: Ligne, message: string, m: Date): Promise<void> {
  if (t.essais + 1 >= ESSAIS_MAX) return echouer(t, message, m);
  await db
    .update(televersement)
    .set({ statut: "a_envoyer", tachePaperless: null, essais: t.essais + 1, erreur: message, majAt: m })
    .where(eq(televersement.id, t.id));
}

async function interroger(t: Ligne, client: ClientPaperless, m: Date, signal: AbortSignal): Promise<void> {
  const expire = m.getTime() - t.majAt.getTime() > DELAI_EN_COURS_MAX_MS;
  const delaiDepasse = () => reessayerPlusTard(t, "Paperless n'a pas terminé le traitement dans l'heure.", m);
  try {
    const etat = await client.etatTeleversement(t.tachePaperless ?? "", signal);
    if (signal.aborted) return;
    if (etat.etat === "reussi" || etat.etat === "doublon") return await terminer(t, etat.documentId, m);
    if (etat.etat === "echec") return await echouer(t, "Paperless n'a pas pu traiter le fichier.", m);
    if (expire) await delaiDepasse();
  } catch (e) {
    if (signal.aborted) return;
    if (e instanceof ErreurPaperless && !e.temporaire) return await echouer(t, "Paperless a refusé la demande.", m);
    if (expire) await delaiDepasse();
    // Erreur temporaire avant le délai : on réinterrogera au prochain passage.
  }
}

async function envoyer(t: Ligne, client: ClientPaperless, m: Date, signal: AbortSignal): Promise<void> {
  if (!t.contenu) return echouer(t, "Contenu du fichier absent.", m);
  try {
    const uuid = await client.televerser({ nom: t.nom, type: t.typeMime, contenu: t.contenu }, signal);
    if (signal.aborted) return;
    await db
      .update(televersement)
      .set({ statut: "en_cours", tachePaperless: uuid, erreur: null, majAt: m })
      .where(and(eq(televersement.id, t.id), eq(televersement.statut, "a_envoyer")));
  } catch (e) {
    if (signal.aborted) return;
    if (e instanceof ErreurPaperless && !e.temporaire) return echouer(t, "Paperless a refusé le fichier.", m);
    await reessayerPlusTard(t, "Paperless est injoignable ou occupé ; nouvel essai prévu.", m);
  }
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
        await interroger(t, client, maintenant(), signal);
      }

      for (const t of aEnvoyer) {
        if (signal.aborted) return;
        await envoyer(t, client, maintenant(), signal);
      }
    },
  };
}
