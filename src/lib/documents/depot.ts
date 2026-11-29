// Dépôt d'un document depuis l'appli : contrôle du fichier (taille, type annoncé ET octets réels) puis mise en file
// d'envoi vers Paperless (origine « depot »). Logique pure côté serveur, séparée de l'action pour être testable.
// Rien n'est écrit tant que le fichier n'est pas jugé valide ; aucun nom de fichier n'est journalisé.
import { randomUUID } from "node:crypto";
import { journaliser } from "@/lib/audit";
import { ajouterTeleversement } from "@/worker/taches/envoi-paperless";

export const TAILLE_MAX_DEPOT = 25 * 1024 * 1024;
export const MESSAGE_DEPOT_OK = "Document ajouté, il sera lisible dans quelques minutes.";

export type IssueDepot = { ok: true; message: string } | { ok: false; message: string };

type Famille = "pdf" | "jpeg" | "png" | "webp" | "heic";

const FAMILLES_PAR_MIME: Record<string, Famille> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heic",
};

const MARQUES_HEIC = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "msf1"]);

const MIME_PAR_FAMILLE: Record<Famille, string> = {
  pdf: "application/pdf",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
};

/** Famille réelle du fichier d'après ses premiers octets, ou null si le format n'est pas accepté. */
export function familleParOctets(o: Buffer): Famille | null {
  if (o.length >= 4 && o.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (o.length >= 3 && o[0] === 0xff && o[1] === 0xd8 && o[2] === 0xff) return "jpeg";
  if (o.length >= 4 && o[0] === 0x89 && o.subarray(1, 4).toString("latin1") === "PNG") return "png";
  if (o.length >= 12 && o.subarray(0, 4).toString("latin1") === "RIFF" && o.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  // HEIC/HEIF : boîte « ftyp » puis marque de 4 octets ; un mp4 (isom, mp42…) n'est pas une image.
  if (o.length >= 12 && o.subarray(4, 8).toString("latin1") === "ftyp" && MARQUES_HEIC.has(o.subarray(8, 12).toString("latin1"))) return "heic";
  return null;
}

/** Valide le fichier puis le met en file d'envoi. Renvoie un message simple, jamais d'erreur brute. */
export async function deposerDocument(fichier: unknown, utilisateurId: string): Promise<IssueDepot> {
  if (!(fichier instanceof File) || fichier.size === 0) return { ok: false, message: "Choisissez un document à ajouter." };
  if (fichier.size > TAILLE_MAX_DEPOT) return { ok: false, message: "Ce fichier est trop lourd (25 Mo au plus)." };
  const contenu = Buffer.from(await fichier.arrayBuffer());
  // Type absent (certains téléphones n'en envoient pas pour le HEIC) : on se fie aux octets réels.
  const reelle = familleParOctets(contenu);
  const declaree = fichier.type.toLowerCase();
  const attendue = declaree === "" ? reelle : FAMILLES_PAR_MIME[declaree];
  if (!attendue || reelle !== attendue) {
    return { ok: false, message: "Ce type de fichier n'est pas accepté. Choisissez un PDF ou une photo." };
  }
  const origineId = randomUUID();
  await ajouterTeleversement({
    origine: "depot",
    origineId,
    nom: fichier.name.slice(0, 200) || "document",
    typeMime: declaree || MIME_PAR_FAMILLE[attendue],
    contenu,
    creePar: utilisateurId,
  });
  await journaliser({ utilisateurId, action: "document.depose", cible: origineId, details: { taille: contenu.length } });
  return { ok: true, message: MESSAGE_DEPOT_OK };
}
