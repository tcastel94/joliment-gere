// Garde des préparations de test destructives (tests/integration/setup.ts, tests/e2e/preparation-globale.ts) : avant tout
// « drop schema », vérifie que la base visée est bien une base de test, jamais la base de dev ou de production.
import { nomBase } from "../src/lib/nom-base";

/** Lève une erreur si `urlTest` ne vise pas une base « *_test » distincte de la base principale (`urlPrincipale`). */
export function verifierBaseDeTest(urlTest: string, urlPrincipale: string | undefined): void {
  const nom = nomBase(urlTest);
  if (!nom) throw new Error("Refus de recréer la base de test : DATABASE_URL_TEST est illisible.");
  if (!nom.endsWith("_test")) throw new Error(`Refus de recréer la base « ${nom} » : son nom doit finir par « _test ».`);
  if (urlPrincipale && nomBase(urlPrincipale) === nom) {
    throw new Error(`Refus de recréer la base « ${nom} » : c'est aussi la base de DATABASE_URL.`);
  }
}
