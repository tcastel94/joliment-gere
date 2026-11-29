// Configuration Playwright : tests de bout en bout sur PC et téléphone, serveur de production local sur le port 3100,
// branché sur la base de TEST (DATABASE_URL_TEST, recréée et peuplée par tests/e2e/preparation-globale.ts).
import { defineConfig, devices } from "@playwright/test";
import { config as lireEnv } from "dotenv";

// Seule DATABASE_URL_TEST est reprise de .env : y charger tout (NODE_ENV=development…) casserait `next build`.
const fichierEnv: Record<string, string> = {};
lireEnv({ processEnv: fichierEnv, quiet: true });
process.env.DATABASE_URL_TEST ??= fichierEnv.DATABASE_URL_TEST;

const PORT = 3100;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  reporter: "list",
  globalSetup: "./tests/e2e/preparation-globale.ts",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "pc",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "telephone",
      use: { ...devices["Pixel 7"] },
    },
  ],
  webServer: {
    command: `pnpm build && pnpm start`,
    // Attente par port TCP : la page peut répondre 404 avant d'exister.
    port: PORT,
    // JG_CONNECTEURS_FACTICES=1 : faux Ollama, faux Claude et faux Paperless, sans réseau (accepté par l'appli seulement
    // parce que le nom de la base de test finit par « _test »).
    env: { PORT: String(PORT), DATABASE_URL: process.env.DATABASE_URL_TEST ?? "", JG_CONNECTEURS_FACTICES: "1" },
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
