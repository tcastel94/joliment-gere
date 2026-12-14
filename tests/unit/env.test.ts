// Tests unitaires de chargerEnv : liste des variables manquantes/invalides, clé maître de 32 octets.
import { expect, test } from "vitest";
import { chargerEnv } from "@/lib/env";

const cle = Buffer.alloc(32, 1).toString("base64");
const valide = {
  DATABASE_URL: "postgres://x@127.0.0.1:5433/jg",
  JG_CLE_MAITRE: cle,
  JG_URL_PUBLIQUE: "http://127.0.0.1:3100",
  NODE_ENV: "test",
};

test("accepte un environnement valide", () => {
  expect(chargerEnv(valide).JG_CLE_MAITRE).toBe(cle);
});

test("liste toutes les variables manquantes", () => {
  expect(() => chargerEnv({})).toThrow(/DATABASE_URL[\s\S]*JG_CLE_MAITRE[\s\S]*JG_URL_PUBLIQUE/);
});

test("refuse une clé qui ne fait pas 32 octets", () => {
  const court = Buffer.alloc(16).toString("base64");
  expect(() => chargerEnv({ ...valide, JG_CLE_MAITRE: court })).toThrow(/JG_CLE_MAITRE/);
});

test("l'environnement minimal du Bloc 0 reste valide et les connecteurs ont leurs défauts", () => {
  const e = chargerEnv(valide);
  expect(e.JG_OLLAMA_URL).toBe("http://192.168.2.3:11434");
  expect(e.JG_OLLAMA_MODELE).toBe("qwen3.5:9b");
  expect(e.JG_OLLAMA_MODELE_EMBED).toBe("bge-m3");
  expect(e.JG_CLAUDE_MODELE).toBe("claude-opus-5-5");
  expect(e.JG_PLAFOND_CLAUDE_MICRODOLLARS).toBe(20000000);
  expect(e.JG_PAPERLESS_URL).toBeUndefined();
  expect(e.JG_CONNECTEURS_FACTICES).toBeUndefined();
});

test("refuse les connecteurs factices hors base de test", () => {
  expect(() => chargerEnv({ ...valide, JG_CONNECTEURS_FACTICES: "1" })).toThrow(/JG_CONNECTEURS_FACTICES/);
});

test("accepte les connecteurs factices sur une base se terminant par _test", () => {
  const e = chargerEnv({ ...valide, DATABASE_URL: "postgres://x@127.0.0.1:5434/jg_test", JG_CONNECTEURS_FACTICES: "1" });
  expect(e.JG_CONNECTEURS_FACTICES).toBe("1");
});

test("refuse un plafond Claude non entier", () => {
  expect(() => chargerEnv({ ...valide, JG_PLAFOND_CLAUDE_MICRODOLLARS: "12.5" })).toThrow(/JG_PLAFOND_CLAUDE_MICRODOLLARS/);
  expect(() => chargerEnv({ ...valide, JG_PLAFOND_CLAUDE_MICRODOLLARS: "abc" })).toThrow(/JG_PLAFOND_CLAUDE_MICRODOLLARS/);
});

test("classement par Claude : éteint par défaut, « 0 » ou « 1 » seulement, modèle facultatif", () => {
  const e = chargerEnv(valide);
  expect(e.JG_CLASSEMENT_CLAUDE).toBeUndefined();
  expect(e.JG_CLAUDE_MODELE_CLASSEMENT).toBeUndefined();
  expect(chargerEnv({ ...valide, JG_CLASSEMENT_CLAUDE: "1", JG_CLAUDE_MODELE_CLASSEMENT: "modele-exemple" })).toMatchObject({
    JG_CLASSEMENT_CLAUDE: "1",
    JG_CLAUDE_MODELE_CLASSEMENT: "modele-exemple",
  });
  expect(chargerEnv({ ...valide, JG_CLASSEMENT_CLAUDE: "0" }).JG_CLASSEMENT_CLAUDE).toBe("0");
  expect(() => chargerEnv({ ...valide, JG_CLASSEMENT_CLAUDE: "oui" })).toThrow(/JG_CLASSEMENT_CLAUDE/);
  // Ligne du modèle décommentée sans valeur : lue comme absente, l'appli démarre.
  const vide = chargerEnv({ ...valide, JG_CLASSEMENT_CLAUDE: "", JG_CLAUDE_MODELE_CLASSEMENT: "" });
  expect(vide.JG_CLASSEMENT_CLAUDE).toBeUndefined();
  expect(vide.JG_CLAUDE_MODELE_CLASSEMENT).toBeUndefined();
});
