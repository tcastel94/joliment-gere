// Faux client Paperless en mémoire (tests d'intégration et e2e, JG_CONNECTEURS_FACTICES=1). Une seule instance par
// processus. Aucun accès réseau.
import { createHash, randomUUID } from "node:crypto";
import { ErreurPaperless, type ClientPaperless } from "./client";

/** Plus petit PDF valide, renvoyé pour un identifiant inconnu (utilisé par l'e2e). */
const PDF_MINIMAL = Buffer.from(
  "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

type Stocke = { id: number; titre: string; type: string; nom: string; contenu: Buffer; creeLe: Date | null };

const taches = new Map<string, { etat: "reussi" | "doublon"; documentId: number }>();
const documents = new Map<number, Stocke>();
const parEmpreinte = new Map<string, number>();
let prochainId = 1;

export const clientPaperlessFactice: ClientPaperless = {
  async televerser(f) {
    const uuid = randomUUID();
    const empreinte = createHash("sha256").update(f.contenu).digest("hex");
    const existant = parEmpreinte.get(empreinte);
    if (existant !== undefined) {
      taches.set(uuid, { etat: "doublon", documentId: existant });
      return uuid;
    }
    const id = prochainId++;
    documents.set(id, {
      id,
      titre: f.titre ?? f.nom,
      type: f.type,
      nom: f.nom,
      contenu: Buffer.from(f.contenu),
      creeLe: f.creeLe ?? null,
    });
    parEmpreinte.set(empreinte, id);
    taches.set(uuid, { etat: "reussi", documentId: id });
    return uuid;
  },

  async etatTeleversement(uuid) {
    return taches.get(uuid) ?? { etat: "echec", raison: "tâche inconnue" };
  },

  async lireDocument(id) {
    const d = documents.get(id);
    if (!d) throw new ErreurPaperless(`Paperless a répondu 404 (document factice ${id}).`, false);
    return {
      id,
      titre: d.titre,
      contenu: d.type.startsWith("text/plain") ? d.contenu.toString("utf8") : "Texte reconnu du document factice.",
      typeMime: d.type,
      creeLe: d.creeLe,
    };
  },

  async telechargerOriginal(id) {
    const d = documents.get(id);
    const contenu = d?.contenu ?? PDF_MINIMAL;
    return {
      contenu: new Response(new Uint8Array(contenu)).body!,
      type: d?.type ?? "application/pdf",
      nom: d?.nom ?? `document-${id}.pdf`,
    };
  },

  /** Supprime définitivement le document (et son empreinte : le même contenu pourra être renvoyé). Idempotent. */
  async supprimerDocument(id) {
    documents.delete(id);
    for (const [empreinte, docId] of parEmpreinte) if (docId === id) parEmpreinte.delete(empreinte);
  },
};
