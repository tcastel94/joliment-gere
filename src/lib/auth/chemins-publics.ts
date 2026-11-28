// Liste des chemins accessibles sans session ; tout le reste est redirigé vers /connexion par le middleware.
const EXACTS = new Set(["/connexion", "/api/sante", "/manifest.webmanifest", "/sw.js", "/hors-ligne.html", "/favicon.ico"]);

// « /connexion/ » couvre la route qui efface un cookie invalide (/connexion/fin) ; « /_next/ » les fichiers internes de Next.
const PREFIXES = ["/connexion/", "/icones/", "/_next/"];

export function estCheminPublic(chemin: string): boolean {
  return EXACTS.has(chemin) || PREFIXES.some((p) => chemin.startsWith(p));
}
