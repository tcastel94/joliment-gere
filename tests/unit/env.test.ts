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
