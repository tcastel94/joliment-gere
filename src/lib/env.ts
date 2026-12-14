// Chargement et validation des variables d'environnement (zod) ; erreur unique listant tout ce qui manque.
import { z } from "zod";
import { nomBase } from "./nom-base";

const cleMaitre = z.string().refine(
  (v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, "base64").length === 32,
  "doit être une clé base64 de exactement 32 octets (openssl rand -base64 32)",
);

/** Chaîne vide → absente (pour les variables facultatives qu'on peut laisser sans valeur dans le fichier). */
const videEnAbsent = (v: unknown) => (v === "" ? undefined : v);

const schemaEnv = z.object({
  DATABASE_URL: z.string().min(1, "obligatoire"),
  JG_CLE_MAITRE: cleMaitre,
  JG_URL_PUBLIQUE: z.url("doit être une URL"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Connecteurs du Bloc 1a : tous facultatifs (le Bloc 0 démarre sans eux ; « non configuré » = tâche sans effet).
  JG_PAPERLESS_URL: z.url("doit être une URL").optional(),
  JG_OLLAMA_URL: z.url("doit être une URL").default("http://192.168.2.3:11434"),
  JG_OLLAMA_MODELE: z.string().min(1).default("qwen3.5:9b"),
  JG_OLLAMA_MODELE_EMBED: z.string().min(1).default("bge-m3"),
  JG_IMAP_UTILISATEUR: z.string().min(1).optional(),
  JG_CLAUDE_MODELE: z.string().min(1).default("claude-opus-5-5"),
  // Classement des paiements par carte et des prélèvements par Claude : « 1 » l'active (éteint par défaut : aucun
  // libellé bancaire ne sort du réseau local). Modèle facultatif, sinon celui de l'assistant.
  // Une valeur vide (ligne du modèle décommentée telle quelle) est lue comme absente : l'appli démarre, rien ne sort.
  JG_CLASSEMENT_CLAUDE: z.preprocess(videEnAbsent, z.enum(["0", "1"], "doit valoir « 0 » ou « 1 », ou être absente").optional()),
  JG_CLAUDE_MODELE_CLASSEMENT: z.preprocess(videEnAbsent, z.string().min(1).optional()),
  JG_PLAFOND_CLAUDE_MICRODOLLARS: z
    .string()
    .regex(/^\d+$/, "doit être un entier positif (microdollars)")
    .default("20000000")
    .transform(Number),
  // "1" = faux clients Ollama, Claude et Paperless ; uniquement sur une base « *_test » (cf. superRefine).
  JG_CONNECTEURS_FACTICES: z.literal("1", "doit valoir « 1 » ou être absente").optional(),
}).superRefine((v, ctx) => {
  if (v.JG_CONNECTEURS_FACTICES && !nomBase(v.DATABASE_URL)?.endsWith("_test")) {
    ctx.addIssue({
      code: "custom",
      path: ["JG_CONNECTEURS_FACTICES"],
      message: "refusée : réservée aux bases de test (nom de base finissant par « _test »)",
    });
  }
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
