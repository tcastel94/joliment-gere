// Nom de la base dans une URL PostgreSQL ; partagé par la garde des tests et la validation de l'environnement.

/** Nom de la base dans une URL PostgreSQL (`postgres://…/nom`), ou null si l'URL est illisible. */
export function nomBase(url: string): string | null {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, "")) || null;
  } catch {
    return null;
  }
}
