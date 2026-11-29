// Tests d'intégration du ménage des images intégrées aux mails déjà enregistrées (reclasserImagesEnLigne) : faux
// Paperless en mémoire, source IMAP simulée par une fonction. Aucune adresse réelle.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { document, fragment, mail, pieceJointe, televersement } from "@/lib/db/schema";
import { reclasserImagesEnLigne } from "@/lib/mails/reclasser-images";
import { clientPaperlessFactice } from "@/lib/paperless/factice";
import type { ClientPaperless } from "@/lib/paperless/client";

const IMAGE_LIGNE = Buffer.alloc(40_000, 7);
const IMAGE_JOINTE = Buffer.alloc(40_000, 9);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Source MIME : HTML avec une image intégrée (Content-ID) et une image jointe explicitement. */
function sourceMime(): Buffer {
  const texte = [
    "From: a@exemple.test",
    "To: b@exemple.test",
    "Subject: Objet",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="ext"',
    "",
    "--ext",
    'Content-Type: multipart/related; boundary="int"',
    "",
    "--int",
    "Content-Type: text/html; charset=utf-8",
    "",
    '<p>Bonjour <img src="cid:logo1"></p>',
    "--int",
    "Content-Type: image/png",
    "Content-ID: <logo1>",
    "Content-Disposition: inline; filename=logo.png",
    "Content-Transfer-Encoding: base64",
    "",
    IMAGE_LIGNE.toString("base64"),
    "--int--",
    "--ext",
    "Content-Type: image/jpeg",
    "Content-Disposition: attachment; filename=photo.jpg",
    "Content-Transfer-Encoding: base64",
    "",
    IMAGE_JOINTE.toString("base64"),
    "--ext--",
    "",
  ].join("\r\n");
  return Buffer.from(texte);
}

let n = 0;
async function creerMail() {
  n++;
  const [m] = await db.insert(mail).values({ gmMsgid: `rc${n}`, uid: n, filId: "f", statut: "foyer", objet: "Objet" }).returning();
  return m!;
}

/** Image « déjà envoyée » : téléversement terminé, document Paperless réel (faux client), fragments indexés. */
async function imageEnvoyee(mailId: string, contenu: Buffer, nom: string) {
  const uuid = await clientPaperlessFactice.televerser({ nom, type: "image/png", contenu });
  const e = await clientPaperlessFactice.etatTeleversement(uuid);
  if (e.etat !== "reussi" && e.etat !== "doublon") throw new Error("inattendu");
  const [doc] = await db.insert(document).values({ paperlessId: e.documentId, titre: nom, typeMime: "image/png", origine: "piece_jointe" }).returning();
  const [pj] = await db
    .insert(pieceJointe)
    .values({ mailId, nom, typeMime: "image/png", taille: contenu.length, sha256: sha(contenu), statut: "envoyee" })
    .returning();
  const [t] = await db
    .insert(televersement)
    .values({ origine: "piece_jointe", origineId: pj!.id, nom, typeMime: "image/png", statut: "termine", documentId: doc!.id })
    .returning();
  await db.update(pieceJointe).set({ televersementId: t!.id }).where(eq(pieceJointe.id, pj!.id));
  await db.insert(fragment).values({ sourceType: "document", documentId: doc!.id, position: 0, texte: "x", vecteur: Array(1024).fill(0) });
  return { pieceId: pj!.id, televersementId: t!.id, documentId: doc!.id, paperlessId: e.documentId };
}

async function imageATrier(mailId: string, contenu: Buffer, nom: string) {
  const [pj] = await db
    .insert(pieceJointe)
    .values({ mailId, nom, typeMime: "image/jpeg", taille: contenu.length, sha256: sha(contenu), statut: "en_attente_tri", contenu })
    .returning();
  return pj!.id;
}

const piece = async (id: string) => (await db.select().from(pieceJointe).where(eq(pieceJointe.id, id)))[0]!;
const lireSource = async () => sourceMime();
const avec = (o: Partial<Parameters<typeof reclasserImagesEnLigne>[0]> = {}) =>
  reclasserImagesEnLigne({ paperless: clientPaperlessFactice, lireSource, ...o });

beforeEach(async () => {
  await db.delete(fragment);
  await db.delete(televersement);
  await db.delete(document);
  await db.delete(pieceJointe);
  await db.delete(mail);
});

test("image en ligne déjà envoyée : document Paperless, document, fragments et téléversement supprimés, pièce ignorée", async () => {
  const m = await creerMail();
  const env = await imageEnvoyee(m.id, IMAGE_LIGNE, "logo.png");
  const resume = await avec();
  expect(resume).toMatchObject({
    mailsRelus: 1,
    imagesEnLigne: 1,
    documentsPaperlessSupprimes: 1,
    televersementsSupprimes: 1,
    piecesIgnorees: 1,
    mailsIntrouvables: 0,
  });
  await expect(clientPaperlessFactice.lireDocument(env.paperlessId)).rejects.toThrow();
  expect(await db.select().from(document)).toHaveLength(0);
  expect(await db.select().from(fragment)).toHaveLength(0);
  expect(await db.select().from(televersement)).toHaveLength(0);
  expect(await piece(env.pieceId)).toMatchObject({ statut: "ignoree", contenu: null, televersementId: null, enLigne: true });
});

test("image jointe : en_ligne passe à faux, rien d'autre ne change", async () => {
  const m = await creerMail();
  const id = await imageATrier(m.id, IMAGE_JOINTE, "photo.jpg");
  const resume = await avec();
  expect(resume).toMatchObject({ mailsRelus: 1, imagesEnLigne: 0, piecesIgnorees: 0 });
  const p = await piece(id);
  expect(p).toMatchObject({ statut: "en_attente_tri", enLigne: false });
  expect(p.contenu).not.toBeNull();
});

test("image en ligne encore en attente de tri, ou en attente d'envoi : devient ignorée, téléversement supprimé", async () => {
  const m = await creerMail();
  const id = await imageATrier(m.id, IMAGE_LIGNE, "logo.png");
  const resume = await avec();
  expect(resume).toMatchObject({ imagesEnLigne: 1, piecesIgnorees: 1, televersementsSupprimes: 0, documentsPaperlessSupprimes: 0 });
  expect(await piece(id)).toMatchObject({ statut: "ignoree", contenu: null, enLigne: true });

  // À envoyer : le téléversement en file est supprimé.
  const m2 = await creerMail();
  const [pj] = await db
    .insert(pieceJointe)
    .values({ mailId: m2.id, nom: "logo.png", typeMime: "image/png", taille: IMAGE_LIGNE.length, sha256: sha(IMAGE_LIGNE), statut: "a_envoyer" })
    .returning();
  const [t] = await db
    .insert(televersement)
    .values({ origine: "piece_jointe", origineId: pj!.id, nom: "logo.png", typeMime: "image/png", contenu: IMAGE_LIGNE, statut: "a_envoyer" })
    .returning();
  await db.update(pieceJointe).set({ televersementId: t!.id }).where(eq(pieceJointe.id, pj!.id));
  const r2 = await avec();
  expect(r2).toMatchObject({ televersementsSupprimes: 1, piecesIgnorees: 1 });
  expect(await db.select().from(televersement)).toHaveLength(0);
  expect(await piece(pj!.id)).toMatchObject({ statut: "ignoree", televersementId: null });
});

test("téléversement en cours : laissé tel quel et signalé ; relancé plus tard, il est traité", async () => {
  const m = await creerMail();
  const env = await imageEnvoyee(m.id, IMAGE_LIGNE, "logo.png");
  await db.update(televersement).set({ statut: "en_cours" }).where(eq(televersement.id, env.televersementId));
  const r1 = await avec();
  expect(r1).toMatchObject({ enCours: 1, piecesIgnorees: 0, documentsPaperlessSupprimes: 0 });
  expect((await piece(env.pieceId)).statut).toBe("envoyee");
  await db.update(televersement).set({ statut: "termine" }).where(eq(televersement.id, env.televersementId));
  const r2 = await avec();
  expect(r2).toMatchObject({ enCours: 0, piecesIgnorees: 1, documentsPaperlessSupprimes: 1 });
});

test("document partagé avec un autre téléversement : il est conservé, seul le téléversement de l'image est supprimé", async () => {
  const m = await creerMail();
  const env = await imageEnvoyee(m.id, IMAGE_LIGNE, "logo.png");
  await db.insert(televersement).values({ origine: "depot", origineId: "dep1", nom: "x.png", typeMime: "image/png", statut: "termine", documentId: env.documentId });
  const resume = await avec();
  expect(resume).toMatchObject({ televersementsSupprimes: 1, documentsPaperlessSupprimes: 0, piecesIgnorees: 1 });
  expect(await db.select().from(document)).toHaveLength(1);
  expect((await clientPaperlessFactice.lireDocument(env.paperlessId)).id).toBe(env.paperlessId);
});

test("--simulation : rien n'est modifié ni supprimé, mais les comptes sont affichés", async () => {
  const m = await creerMail();
  const env = await imageEnvoyee(m.id, IMAGE_LIGNE, "logo.png");
  const jointe = await imageATrier(m.id, IMAGE_JOINTE, "photo.jpg");
  const resume = await avec({ simulation: true });
  expect(resume).toMatchObject({ mailsRelus: 1, imagesEnLigne: 1, documentsPaperlessSupprimes: 1, televersementsSupprimes: 1, piecesIgnorees: 1 });
  expect((await clientPaperlessFactice.lireDocument(env.paperlessId)).id).toBe(env.paperlessId);
  expect(await db.select().from(document)).toHaveLength(1);
  expect(await db.select().from(fragment)).toHaveLength(1);
  expect(await db.select().from(televersement)).toHaveLength(1);
  expect(await piece(env.pieceId)).toMatchObject({ statut: "envoyee", enLigne: null });
  expect(await piece(jointe)).toMatchObject({ enLigne: null });
});

test("idempotence : un second passage n'a plus rien à faire", async () => {
  const m = await creerMail();
  await imageEnvoyee(m.id, IMAGE_LIGNE, "logo.png");
  await imageATrier(m.id, IMAGE_JOINTE, "photo.jpg");
  await avec();
  const second = await avec();
  expect(second).toMatchObject({ mailsRelus: 0, imagesEnLigne: 0, documentsPaperlessSupprimes: 0, televersementsSupprimes: 0, piecesIgnorees: 0 });
});

test("mail introuvable dans la boîte : laissé tel quel et compté", async () => {
  const m = await creerMail();
  const env = await imageEnvoyee(m.id, IMAGE_LIGNE, "logo.png");
  const resume = await avec({ lireSource: async () => null });
  expect(resume).toMatchObject({ mailsRelus: 0, mailsIntrouvables: 1, piecesIgnorees: 0 });
  expect(await piece(env.pieceId)).toMatchObject({ statut: "envoyee", enLigne: null });
});

test("Paperless en panne pendant la suppression : le mail est laissé tel quel (rien de modifié en base) et compté en erreur", async () => {
  const m = await creerMail();
  const env = await imageEnvoyee(m.id, IMAGE_LIGNE, "logo.png");
  const paperless: ClientPaperless = { ...clientPaperlessFactice, supprimerDocument: async () => { throw new Error("panne"); } };
  const resume = await avec({ paperless });
  expect(resume).toMatchObject({ mailsEnErreur: 1, piecesIgnorees: 0 });
  expect(await piece(env.pieceId)).toMatchObject({ statut: "envoyee", enLigne: null });
  expect(await db.select().from(document)).toHaveLength(1);
});
