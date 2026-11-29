// En-têtes de service d'un fichier original. Le type venu de Paperless n'est pas fiable (pièces jointes et Drive ne sont
// pas filtrés) : seuls PDF et images matricielles sont affichés en ligne avec leur type ; tout le reste (HTML, SVG…)
// est forcé en téléchargement binaire pour ne jamais exécuter de script sur l'origine de l'appli.
const EN_LIGNE = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

/** Nom de fichier sûr pour un en-tête : sans retour à la ligne, guillemet, barre ni caractère de contrôle. */
function nomSur(nom: string): string {
  const net = nom.replace(/[\u0000-\u001f\u007f"\\/;]/g, "_").trim().slice(0, 200);
  return net || "document";
}

export function entetesFichier(typeOriginal: string, titre: string, telecharger: boolean): Record<string, string> {
  const type = typeOriginal.split(";")[0]!.trim().toLowerCase();
  const sur = EN_LIGNE.has(type);
  const h: Record<string, string> = {
    "Content-Type": sur ? type : "application/octet-stream",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (telecharger || !sur) {
    h["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(nomSur(titre)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
  } else {
    h["Content-Disposition"] = "inline";
  }
  // Le visionneur PDF des navigateurs ne supporte pas toujours une CSP : le PDF n'en reçoit pas.
  if (type !== "application/pdf") h["Content-Security-Policy"] = "sandbox; default-src 'none'";
  return h;
}
