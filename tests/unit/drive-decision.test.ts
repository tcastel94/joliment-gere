// Tests des décisions pures de la synchronisation Drive.
import { expect, test } from "vitest";
import { decisionFichier, formatExport, type FichierDrive } from "@/lib/drive/decision";

const fichier = (p: Partial<FichierDrive> = {}): FichierDrive => ({
  id: "f1", nom: "facture.pdf", typeMime: "application/pdf", md5: "abc", version: "3",
  modifieAt: new Date("2026-01-01T10:00:00Z"), taille: 1000, parents: [], ...p,
});

test("formatExport : Docs et Slides en PDF, Sheets en XLSX, le reste null", () => {
  expect(formatExport("application/vnd.google-apps.document")).toEqual({ mime: "application/pdf", extension: "pdf" });
  expect(formatExport("application/vnd.google-apps.presentation")).toEqual({ mime: "application/pdf", extension: "pdf" });
  expect(formatExport("application/vnd.google-apps.spreadsheet")).toEqual({
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
  });
  expect(formatExport("application/vnd.google-apps.folder")).toBeNull();
  expect(formatExport("application/vnd.google-apps.form")).toBeNull();
  expect(formatExport("application/pdf")).toBeNull();
});

test("fichier inconnu : nouveau", () => {
  expect(decisionFichier(fichier(), null)).toBe("nouveau");
});

test("même version : ignorer ; version différente : nouvelle_version", () => {
  expect(decisionFichier(fichier(), { version: "3", statut: "envoye" })).toBe("ignorer");
  expect(decisionFichier(fichier(), { version: "2", statut: "envoye" })).toBe("nouvelle_version");
});

test("vidéo, audio, archives et formats Google sans export : non_pris_en_charge", () => {
  for (const typeMime of ["video/mp4", "audio/mpeg", "application/zip", "application/x-rar-compressed", "application/x-7z-compressed", "application/vnd.google-apps.form"]) {
    expect(decisionFichier(fichier({ typeMime }), null)).toBe("non_pris_en_charge");
  }
  expect(decisionFichier(fichier({ typeMime: "application/octet-stream", nom: "x.7z" }), null)).toBe("non_pris_en_charge");
  expect(decisionFichier(fichier({ typeMime: "video/mp4" }), { version: "3", statut: "non_pris_en_charge" })).toBe("ignorer");
});

test("un Google Doc est pris en charge (export PDF) ; un fichier énorme ne l'est pas", () => {
  expect(decisionFichier(fichier({ typeMime: "application/vnd.google-apps.document" }), null)).toBe("nouveau");
  expect(decisionFichier(fichier({ taille: 500 * 1024 * 1024 }), null)).toBe("non_pris_en_charge");
});
