// Tests de la priorité de la carte graphique : une question réserve l'IA, le worker attend qu'elle soit libre.
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { occupationIa } from "@/lib/db/schema";
import { attendreIaLibre, reserverIaPourQuestion } from "@/lib/ia/priorite";

beforeEach(async () => {
  await db.delete(occupationIa);
});

/** Résultat d'une promesse après un court instant : "attente" tant qu'elle n'est pas réglée. */
async function etat(p: Promise<void>): Promise<"attente" | "resolue"> {
  return Promise.race([p.then(() => "resolue" as const), new Promise<"attente">((ok) => setTimeout(() => ok("attente"), 150))]);
}

test("attendreIaLibre se résout tout de suite sans réservation", async () => {
  await attendreIaLibre(new AbortController().signal, 20);
});

test("attendreIaLibre attend la libération d'une question puis se résout", async () => {
  const liberer = await reserverIaPourQuestion();
  const p = attendreIaLibre(new AbortController().signal, 20);
  expect(await etat(p)).toBe("attente");
  await liberer();
  expect(await etat(p)).toBe("resolue");
});

test("deux questions simultanées : l'IA reste occupée jusqu'à la libération de la dernière", async () => {
  const l1 = await reserverIaPourQuestion();
  const l2 = await reserverIaPourQuestion();
  await l1();
  expect(await etat(attendreIaLibre(new AbortController().signal, 20))).toBe("attente");
  await l2();
  await attendreIaLibre(new AbortController().signal, 20);
});

test("une réservation expirée ne bloque pas", async () => {
  await db.insert(occupationIa).values({ cle: "question:perimee", jusqua: new Date(Date.now() - 1000) });
  await attendreIaLibre(new AbortController().signal, 20);
});

test("attendreIaLibre rejette dès que le signal est déclenché", async () => {
  const liberer = await reserverIaPourQuestion();
  const ctrl = new AbortController();
  const p = attendreIaLibre(ctrl.signal, 20);
  setTimeout(() => ctrl.abort(), 50);
  await expect(p).rejects.toThrow();
  await liberer();
  await expect(attendreIaLibre(AbortSignal.abort(), 20)).rejects.toThrow();
});
