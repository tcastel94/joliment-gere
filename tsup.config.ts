// Construction du worker et des scripts d'exploitation (migrations, création de compte) : dist/worker.js, dist/migrer.js,
// dist/creer-utilisateur.js, dist/definir-secret.js, dist/questions-reference.js, dist/reclasser-images-mails.js, dist/import-classeur.js, dist/classement-ia-essai.js. Worker : src/worker/index.ts → dist/worker.js (CommonJS, Node 22) ; alias « @/ » résolu via tsconfig.
import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    worker: "src/worker/index.ts",
    migrer: "scripts/migrer.ts",
    "creer-utilisateur": "scripts/creer-utilisateur.ts",
    "definir-secret": "scripts/definir-secret.ts",
    "questions-reference": "scripts/questions-reference.ts",
    "reclasser-images-mails": "scripts/reclasser-images-mails.ts",
    "import-classeur": "scripts/import-classeur.ts",
    "classement-ia-essai": "scripts/classement-ia-essai.ts",
  },
  outDir: "dist",
  format: ["cjs"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
  // Les dépendances (pg, pg-boss, drizzle-orm, zod…) restent dans node_modules, seul notre code est groupé.
});
