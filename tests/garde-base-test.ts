// Garde des préparations de test destructives (tests/integration/setup.ts, tests/e2e/preparation-globale.ts) : avant tout
// « drop schema », vérifie que la base visée est bien une base de test, jamais la base de dev ou de production.

/** Nom de la base dans une URL PostgreSQL (`postgres://…/nom`), ou null si l'URL est illisible. */
function nomBase(url: string): string | null {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, "")) || null;
  } catch {
    return null;
  }
}

/** Lève une erreur si `urlTest` ne vise pas une base « *_test » distincte de la base principale (`urlPrincipale`). */
export function verifierBaseDeTest(urlTest: string, urlPrincipale: string | undefined): void {
  const nom = nomBase(urlTest);
  if (!nom) throw new Error("Refus de recréer la base de test : DATABASE_URL_TEST est illisible.");
  if (!nom.endsWith("_test")) throw new Error(`Refus de recréer la base « ${nom} » : son nom doit finir par « _test ».`);
  if (urlPrincipale && nomBase(urlPrincipale) === nom) {
    throw new Error(`Refus de recréer la base « ${nom} » : c'est aussi la base de DATABASE_URL.`);
  }
}
