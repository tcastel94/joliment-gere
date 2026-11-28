// Tests unitaires de la garde des préparations destructives (drop schema) : seule une base « *_test » distincte de
// la base principale (DATABASE_URL) peut être recréée.
import { expect, test } from "vitest";
import { verifierBaseDeTest } from "../garde-base-test";

const DEV = "postgres://jg:x@127.0.0.1:5433/jg";
const TEST = "postgres://jg:x@127.0.0.1:5434/jg_test";

test("base de test distincte, nom en _test → acceptée", () => {
  expect(() => verifierBaseDeTest(TEST, DEV)).not.toThrow();
  expect(() => verifierBaseDeTest(TEST, undefined)).not.toThrow();
});

test("nom ne finissant pas par _test → refus", () => {
  expect(() => verifierBaseDeTest("postgres://jg:x@127.0.0.1:5434/jg", undefined)).toThrow(
    "Refus de recréer la base « jg » : son nom doit finir par « _test ».",
  );
  expect(() => verifierBaseDeTest("postgres://jg:x@127.0.0.1:5434/jg_testing", DEV)).toThrow(/doit finir par « _test »/);
});

test("même base que DATABASE_URL → refus", () => {
  expect(() => verifierBaseDeTest(TEST, "postgres://autre:y@10.0.0.1:5432/jg_test")).toThrow(
    "Refus de recréer la base « jg_test » : c'est aussi la base de DATABASE_URL.",
  );
});

test("URL illisible → refus", () => {
  expect(() => verifierBaseDeTest("pas une url", DEV)).toThrow(/Refus de recréer la base/);
});
