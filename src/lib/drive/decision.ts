// Décisions pures de la synchronisation du Drive : formats exportables, fichiers non pris en charge, et que faire
// d'un fichier vu au regard de ce qu'on connaît déjà. Aucun accès réseau ni base ici.

export type FichierDrive = {
  id: string;
  nom: string;
  typeMime: string;
  md5: string | null;
  version: string;
  modifieAt: Date;
  taille: number | null;
  parents: string[];
};

export const MIME_DOSSIER = "application/vnd.google-apps.folder";
const PREFIXE_GOOGLE = "application/vnd.google-apps.";
/** Au-delà, le fichier n'est pas copié (il serait chargé en mémoire puis stocké en base le temps de l'envoi). */
export const TAILLE_MAX_OCTETS = 100 * 1024 * 1024;

const MIME_ARCHIVES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/x-rar",
  "application/x-7z-compressed",
]);

/** Format d'export d'un document Google natif ; `null` pour les dossiers et les formats sans export utile. */
export function formatExport(mime: string): { mime: string; extension: string } | null {
  switch (mime) {
    case "application/vnd.google-apps.document":
    case "application/vnd.google-apps.presentation":
      return { mime: "application/pdf", extension: "pdf" };
    case "application/vnd.google-apps.spreadsheet":
      return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: "xlsx" };
    default:
      return null;
  }
}

function nonPrisEnCharge(f: FichierDrive): boolean {
  const m = f.typeMime;
  if (m.startsWith("video/") || m.startsWith("audio/") || MIME_ARCHIVES.has(m)) return true;
  if (/\.(zip|rar|7z)$/i.test(f.nom)) return true;
  if (m.startsWith(PREFIXE_GOOGLE) && !formatExport(m)) return true;
  return f.taille !== null && f.taille > TAILLE_MAX_OCTETS;
}

export function decisionFichier(
  f: FichierDrive,
  existant: { version: string; statut: string } | null,
): "ignorer" | "nouveau" | "nouvelle_version" | "non_pris_en_charge" {
  if (existant && existant.version === f.version) return "ignorer";
  if (nonPrisEnCharge(f)) return "non_pris_en_charge";
  return existant ? "nouvelle_version" : "nouveau";
}
