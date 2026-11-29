// Résumé d'une erreur (tâches du worker, appli) pour execution_tache.derniere_erreur et les journaux : nom + message, tronqué, sans secret.
export const TAILLE_MAX_ERREUR = 500;

/**
 * Ne garde que `name: message`. Les erreurs de requête Drizzle (« Failed query: … params: … ») embarquent la
 * requête et ses paramètres, qui peuvent contenir des données personnelles ou des secrets : on garde alors la
 * seule cause (l'erreur PostgreSQL d'origine).
 */
export function resumerErreur(erreur: unknown): string {
  if (!(erreur instanceof Error)) return "Erreur inconnue";
  const source =
    erreur.message.startsWith("Failed query") && erreur.cause instanceof Error ? erreur.cause : erreur;
  const texte = `${source.name}: ${source.message}`;
  return texte.length <= TAILLE_MAX_ERREUR ? texte : `${texte.slice(0, TAILLE_MAX_ERREUR - 1)}…`;
}
