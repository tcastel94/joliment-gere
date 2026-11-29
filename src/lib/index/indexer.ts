// Indexation d'une source (mail ou document) : lecture du texte, fragmentation, vectorisation par paquets de 16
// (Ollama, `attendreIaLibre` avant chaque paquet) puis UNE transaction qui remplace les fragments de la source et
// pose `indexe_at`. Les appels réseau (Paperless, Ollama) se font avant la transaction : une interruption ne laisse
// jamais d'écriture partielle. Idempotent : réindexer remplace les fragments, ne les double pas.
// - Mail qui n'est plus « foyer » : ses fragments sont supprimés et il n'est plus indexé.
// - Document remplacé (`remplace_par`) : idem.
// - Document : sa date chez Paperless (`created`) devient `document.date_document` et la date de ses fragments.
// - Document sans texte (OCR vide) : « vide », `indexe_at` posé pour ne pas le retenter indéfiniment.
// - Image du Drive dont l'OCR a moins de SEUIL_CARACTERES_PHOTO lettres ou chiffres : c'est une photo, pas un scan.
//   Elle est retirée de Paperless et de la base, jamais indexée, et son fichier Drive passe « non pris en charge »
//   (résultat « photo »). Sans effet si le document est aussi référencé par un autre téléversement ou fichier Drive.
// - Paperless absent ou en panne temporaire : « reporte », rien n'est écrit.
// Erreurs : ErreurIaIndisponible / ErreurIaReponseInvalide et toute erreur inattendue remontent à l'appelant.
// Aucun texte de mail ou de document n'est journalisé.
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { document, fichierDrive, fragment, mail, televersement } from "@/lib/db/schema";
import type { ClientIa } from "@/lib/ia/ollama";
import { attendreIaLibre } from "@/lib/ia/priorite";
import { ErreurPaperless, type ClientPaperless } from "@/lib/paperless/client";
import { fragmenter, texteIndexableMail } from "./fragmenter";

export const TAILLE_PAQUET_EMBEDDING = 16;

export type SourceAIndexer = { type: "mail"; id: string } | { type: "document"; id: string };
export type ResultatIndexation = "indexe" | "vide" | "reporte" | "photo";

/** Sous ce nombre de caractères (lettres ou chiffres) d'OCR, une image du Drive est une photo. */
export const SEUIL_CARACTERES_PHOTO = 40;
export const MESSAGE_PHOTO = "Photo sans texte, non indexée.";

const compterLettresChiffres = (t: string) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

/**
 * Retire une photo du Drive : suppression chez Paperless (404 toléré) puis, en une transaction, fragments, document,
 * téléversement, et fichier Drive mis en « non pris en charge ». Renvoie null si le document est partagé avec une
 * autre source (à indexer normalement), « reporte » si Paperless est temporairement indisponible.
 */
async function retirerPhotoDrive(d: typeof document.$inferSelect, deps: { paperless: ClientPaperless }, signal: AbortSignal): Promise<"photo" | "reporte" | null> {
  const ts = await db.select().from(televersement).where(eq(televersement.documentId, d.id));
  const fichiers = await db.select({ driveId: fichierDrive.driveId }).from(fichierDrive).where(eq(fichierDrive.documentId, d.id));
  const t = ts[0];
  if (ts.length !== 1 || !t || t.origine !== "drive") return null;
  const sep = t.origineId.lastIndexOf(":");
  const driveId = t.origineId.slice(0, sep);
  const version = t.origineId.slice(sep + 1);
  if (fichiers.some((f) => f.driveId !== driveId)) return null;
  try {
    await deps.paperless.supprimerDocument(d.paperlessId, signal);
  } catch (e) {
    if (e instanceof ErreurPaperless && e.statut === 404) {
      // Déjà absent : on poursuit.
    } else if (e instanceof ErreurPaperless && e.temporaire) return "reporte";
    else throw e;
  }
  signal.throwIfAborted();
  await db.transaction(async (tx) => {
    const [f] = await tx.select().from(fichierDrive).where(eq(fichierDrive.driveId, driveId)).for("update");
    if (f?.version === version) {
      await tx
        .update(fichierDrive)
        .set({ statut: "non_pris_en_charge", erreur: MESSAGE_PHOTO, erreurAt: null, televersementId: null, documentId: null })
        .where(eq(fichierDrive.driveId, driveId));
    } else if (f) {
      // Une version plus récente est en cours : on ne touche qu'aux liens vers ce document et ce téléversement.
      await tx
        .update(fichierDrive)
        .set({
          documentId: f.documentId === d.id ? null : f.documentId,
          televersementId: f.televersementId === t.id ? null : f.televersementId,
        })
        .where(eq(fichierDrive.driveId, driveId));
    }
    await tx.delete(televersement).where(eq(televersement.id, t.id));
    await tx.delete(fragment).where(eq(fragment.documentId, d.id));
    await tx.delete(document).where(eq(document.id, d.id));
  });
  return "photo";
}

/** Vectorise les fragments par paquets de 16 en laissant la priorité aux questions des utilisateurs. */
async function vectoriser(textes: string[], ia: ClientIa, signal: AbortSignal): Promise<number[][]> {
  const vecteurs: number[][] = [];
  for (let i = 0; i < textes.length; i += TAILLE_PAQUET_EMBEDDING) {
    await attendreIaLibre(signal);
    vecteurs.push(...(await ia.incorporer(textes.slice(i, i + TAILLE_PAQUET_EMBEDDING), signal)));
  }
  return vecteurs;
}

export async function indexerSource(
  s: SourceAIndexer,
  deps: { ia: ClientIa; paperless: ClientPaperless | null },
  signal: AbortSignal = new AbortController().signal,
): Promise<ResultatIndexation> {
  const colonne = s.type === "mail" ? fragment.mailId : fragment.documentId;
  const supprimerFragments = (tx: Pick<typeof db, "delete">) => tx.delete(fragment).where(eq(colonne, s.id));

  // 1. Lecture de la source (et du texte chez Paperless pour un document).
  let texte: string;
  let dateSource: Date | null;
  let dateLue: Date | null = null;
  if (s.type === "mail") {
    const [m] = await db.select().from(mail).where(eq(mail.id, s.id));
    if (!m) return "vide";
    if (m.statut !== "foyer") {
      await db.transaction(async (tx) => {
        await supprimerFragments(tx);
        await tx.update(mail).set({ indexeAt: null }).where(eq(mail.id, s.id));
      });
      return "vide";
    }
    texte = texteIndexableMail({ expediteur: m.expediteur, objet: m.objet, date: m.dateMail, texte: m.texte });
    dateSource = m.dateMail;
  } else {
    const [d] = await db.select().from(document).where(eq(document.id, s.id));
    if (!d) return "vide";
    if (d.remplacePar) {
      await db.transaction(async (tx) => {
        await supprimerFragments(tx);
        await tx.update(document).set({ indexeAt: sql`now()` }).where(eq(document.id, s.id));
      });
      return "vide";
    }
    if (!deps.paperless) return "reporte";
    let lu: Awaited<ReturnType<ClientPaperless["lireDocument"]>>;
    try {
      lu = await deps.paperless.lireDocument(d.paperlessId, signal);
    } catch (e) {
      if (e instanceof ErreurPaperless && e.temporaire) return "reporte";
      throw e;
    }
    if (d.origine === "drive" && d.typeMime.startsWith("image/") && compterLettresChiffres(lu.contenu) < SEUIL_CARACTERES_PHOTO) {
      const r = await retirerPhotoDrive(d, { paperless: deps.paperless }, signal);
      if (r) return r;
    }
    texte = lu.contenu;
    // Date du document selon Paperless (lue dans le document ou transmise à l'envoi) ; sinon celle déjà connue.
    dateLue = lu.creeLe;
    dateSource = lu.creeLe ?? d.dateDocument;
  }

  // 2. Fragmentation et vectorisation (hors transaction).
  const textes = fragmenter(texte);
  const vecteurs = textes.length > 0 ? await vectoriser(textes, deps.ia, signal) : [];
  signal.throwIfAborted();

  // 3. Une transaction : on revérifie que la source est toujours indexable, puis on remplace les fragments.
  return db.transaction(async (tx) => {
    if (s.type === "mail") {
      const [m] = await tx.select({ statut: mail.statut }).from(mail).where(eq(mail.id, s.id)).for("update");
      if (m?.statut !== "foyer") {
        await supprimerFragments(tx);
        if (m) await tx.update(mail).set({ indexeAt: null }).where(eq(mail.id, s.id));
        return "vide";
      }
    } else {
      const [d] = await tx.select({ remplacePar: document.remplacePar }).from(document).where(eq(document.id, s.id)).for("update");
      if (!d || d.remplacePar) {
        await supprimerFragments(tx);
        return "vide";
      }
    }
    await supprimerFragments(tx);
    if (textes.length > 0) {
      await tx.insert(fragment).values(
        textes.map((t, position) => ({
          sourceType: s.type,
          mailId: s.type === "mail" ? s.id : null,
          documentId: s.type === "document" ? s.id : null,
          position,
          texte: t,
          vecteur: vecteurs[position]!,
          dateSource,
        })),
      );
    }
    const succes = { indexeAt: sql`now()`, essaisIndex: 0, erreurIndex: null };
    if (s.type === "mail") await tx.update(mail).set(succes).where(eq(mail.id, s.id));
    else await tx.update(document).set(dateLue ? { ...succes, dateDocument: dateLue } : succes).where(eq(document.id, s.id));
    return textes.length > 0 ? "indexe" : "vide";
  });
}
