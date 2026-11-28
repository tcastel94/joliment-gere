// Applique les migrations Drizzle du dossier drizzle/ (utilisé dans l'image : drizzle-kit n'y est pas installé).
// Lancé avant le serveur : node dist/migrer.js (répertoire courant = racine de l'application).
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, fermerDb } from "@/lib/db";

async function principal(): Promise<void> {
  await migrate(db, { migrationsFolder: "drizzle" });
  console.log("Migrations appliquées.");
}

principal()
  .catch((erreur: unknown) => {
    console.error("Échec des migrations :", erreur);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());
