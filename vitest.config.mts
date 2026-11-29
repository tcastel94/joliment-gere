// Configuration Vitest : projet « unitaire » (parallèle) et projet « intégration » (base de test, fichiers en série).
import "dotenv/config";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  test: {
    passWithNoTests: true,
    coverage: { provider: "v8" },
    projects: [
      {
        resolve: { alias },
        // JSX transformé à la volée (tsconfig garde « preserve » pour Next) : les tests de rendu des composants serveur
        // (react-dom/server) peuvent importer des fichiers .tsx.
        oxc: { jsx: { runtime: "automatic" } },
        test: {
          name: "unitaire",
          include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
          passWithNoTests: true,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          setupFiles: ["tests/integration/setup.ts"],
          // Une seule base de test partagée : jamais deux fichiers en parallèle.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
