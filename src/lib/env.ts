// Chargement et validation des variables d'environnement (zod) ; erreur unique listant tout ce qui manque.
import { z } from "zod";

const cleMaitre = z.string().refine(
  (v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, "base64").length === 32,
  "doit être une clé base64 de exactement 32 octets (openssl rand -base64 32)",
);

const schemaEnv = z.object({
  DATABASE_URL: z.string().min(1, "obligatoire"),
  JG_CLE_MAITRE: cleMaitre,
  JG_URL_PUBLIQUE: z.url("doit être une URL"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type Env = z.infer<typeof schemaEnv>;

/** Valide la source donnée ; lève une erreur listant TOUTES les variables manquantes ou invalides. */
export function chargerEnv(source: Record<string, string | undefined> = process.env): Env {
  const r = schemaEnv.safeParse(source);
  if (r.success) return r.data;
  const lignes = r.error.issues.map((i) => `- ${String(i.path[0])} : ${i.message}`);
  throw new Error(`Environnement invalide :\n${lignes.join("\n")}`);
}

let cache: Env | undefined;

/** Environnement chargé à la première utilisation (évite de planter à l'import, ex. build ou tests unitaires). */
export function env(): Env {
  cache ??= chargerEnv();
  return cache;
}
