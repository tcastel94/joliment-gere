// Constantes de session partagées par le serveur et le middleware (module pur, compatible Edge : aucun accès base).
export const NOM_COOKIE_SESSION = "jg_session";

const JOUR_MS = 24 * 60 * 60 * 1000;

/** Durée de vie d'une session : 30 jours. */
export const DUREE_SESSION_MS = 30 * JOUR_MS;

/** En dessous de 15 jours restants, la session repart pour 30 jours (session glissante). */
export const SEUIL_PROLONGATION_MS = 15 * JOUR_MS;

/** Options du cookie de session ; `maxAge` en secondes, aligné sur l'expiration de la session. */
export function optionsCookieSession(maxAgeSecondes: number) {
  return {
    httpOnly: true,
    // Chromium et Firefox considèrent http://127.0.0.1 et localhost comme sûrs : le cookie Secure y fonctionne aussi.
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: Math.max(0, Math.floor(maxAgeSecondes)),
  };
}
