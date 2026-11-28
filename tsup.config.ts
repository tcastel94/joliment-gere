// Construction du worker : src/worker/index.ts → dist/worker.js (CommonJS, Node 22) ; alias « @/ » résolu via tsconfig.
import { defineConfig } from "tsup";

export default defineConfig({
  entry: { worker: "src/worker/index.ts" },
  outDir: "dist",
  format: ["cjs"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
  // Les dépendances (pg, pg-boss, drizzle-orm, zod…) restent dans node_modules, seul notre code est groupé.
});
