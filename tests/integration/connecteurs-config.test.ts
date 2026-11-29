// Tests d'intégration de la configuration des connecteurs : null = non configuré, erreur claire si un secret est corrompu.
import { beforeEach, expect, test, vi } from "vitest";

// env() est mis en cache : on recharge les modules après chaque changement d'environnement.
async function charger(utilisateur?: string) {
  vi.resetModules();
  vi.unstubAllEnvs();
  if (utilisateur) vi.stubEnv("JG_IMAP_UTILISATEUR", utilisateur);
  const secrets = await import("@/lib/secrets");
  const config = await import("@/lib/connecteurs/config");
  return { ...secrets, ...config };
}

beforeEach(async () => {
  const { db } = await import("@/lib/db");
  const { secret } = await import("@/lib/db/schema");
  await db.delete(secret);
});

test("configImap est null sans utilisateur ni secret", async () => {
  const { configImap } = await charger();
  expect(await configImap()).toBeNull();
});

test("configImap est null avec l'utilisateur mais sans secret, puis complet après enregistrement", async () => {
  const { configImap, enregistrerSecret } = await charger("boite@exemple.test");
  expect(await configImap()).toBeNull();
  await enregistrerSecret("imap.mot_de_passe_application", "abcd efgh");
  expect(await configImap()).toEqual({
    hote: "imap.gmail.com",
    port: 993,
    utilisateur: "boite@exemple.test",
    motDePasse: "abcd efgh",
  });
});

test("configDrive lit le compte de service et lève une erreur claire si le JSON est invalide", async () => {
  const { configDrive, enregistrerSecret } = await charger();
  expect(await configDrive()).toBeNull();
  await enregistrerSecret("drive.compte_service", "pas du json");
  await expect(configDrive()).rejects.toThrow(/drive\.compte_service/);
  await enregistrerSecret("drive.compte_service", JSON.stringify({ client_email: "a@exemple.test" }));
  await expect(configDrive()).rejects.toThrow(/drive\.compte_service/);
  await enregistrerSecret("drive.compte_service", JSON.stringify({ client_email: "a@exemple.test", private_key: "k" }));
  expect(await configDrive()).toEqual({ compteService: { client_email: "a@exemple.test", private_key: "k" } });
});

test("configPaperless et configClaude sont null tant que tout n'est pas renseigné", async () => {
  const { configPaperless, configClaude, enregistrerSecret } = await charger();
  expect(await configPaperless()).toBeNull();
  await enregistrerSecret("paperless.jeton", "jeton");
  expect(await configPaperless()).toBeNull(); // URL absente
  expect(await configClaude()).toBeNull();
  await enregistrerSecret("anthropic.cle_api", "cle");
  expect(await configClaude()).toEqual({ cleApi: "cle", modele: "claude-opus-5-5", plafondMicrodollars: 20000000 });
});

test("configOllama a des valeurs par défaut", async () => {
  const { configOllama } = await charger();
  expect(configOllama()).toEqual({ url: "http://192.168.2.3:11434", modele: "qwen3.5:9b", modeleEmbed: "bge-m3" });
});
