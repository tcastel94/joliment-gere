// Tests unitaires de l'analyse d'un mail brut (fixtures fabriquées, adresses @exemple.test uniquement).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { analyserMail } from "@/lib/mails/analyse";

const lire = (nom: string) => readFileSync(new URL(`../fixtures/mails/${nom}.eml`, import.meta.url));

test("mail simple : expéditeur, destinataires, objet, date, en-têtes", async () => {
  const m = await analyserMail(lire("simple"));
  expect(m.expediteur).toBe("alice@exemple.test");
  expect(m.destinataires).toEqual(["foyer@exemple.test", "bob@exemple.test"]);
  expect(m.objet).toBe("Facture electricite");
  expect(m.date?.toISOString()).toBe("2026-11-02T09:00:00.000Z");
  expect(m.texte).toContain("votre facture est disponible");
  expect(m.entetes).toEqual({ listUnsubscribe: true, precedence: "bulk" });
});

test("HTML seul : texte brut sans balises", async () => {
  const m = await analyserMail(lire("html-seul"));
  expect(m.texte).toContain("Bonjour");
  expect(m.texte).toContain("Morgane");
  expect(m.texte).not.toContain("<");
  expect(m.texte).not.toContain("color:red");
});

test("ISO-8859-1 décodé", async () => {
  const m = await analyserMail(lire("iso-8859-1"));
  expect(m.texte).toContain("déjà");
});

test("pièce jointe : une pièce avec son sha256", async () => {
  const m = await analyserMail(lire("piece-jointe"));
  expect(m.pieces).toHaveLength(1);
  expect(m.pieces[0]).toMatchObject({
    nom: "releve.pdf",
    type: "application/pdf",
    taille: 9,
    sha256: "cf3394a7e842161ab782f63b25373333b7e2bfe3324d870ca03ff60a11bff7e1",
    enLigne: false,
  });
  expect(m.pieces[0]!.contenu.toString()).toBe("Hello PDF");
});

test("un .eml joint reste une pièce jointe", async () => {
  const m = await analyserMail(lire("eml-joint"));
  expect(m.pieces).toHaveLength(1);
  expect(m.pieces[0]!.nom).toBe("original.eml");
  expect(m.pieces[0]!.type).toBe("message/rfc822");
  expect(m.texte).toContain("Mail transmis");
  expect(m.texte).not.toContain("Contenu interne");
});

test("sans corps : texte vide sans erreur", async () => {
  const m = await analyserMail(lire("sans-corps"));
  expect(m.texte).toBe("");
  expect(m.pieces).toEqual([]);
});

test("les NUL sont retirés de tous les champs texte", async () => {
  const src = Buffer.from(
    "From: a\u0000b@exemple.test\r\nTo: c@exemple.test\r\nSubject: x\u0000y\r\nPrecedence: bu\u0000lk\r\nContent-Type: text/plain\r\n\r\ncorps\r\n",
  );
  const m = await analyserMail(src);
  expect(JSON.stringify(m)).not.toContain("\\u0000");
  expect(m.entetes.precedence).toBe("bulk");
});
