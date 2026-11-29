// Tests d'intégration du dépôt de document : mise en file avec l'auteur, refus (trop lourd, faux type) sans rien écrire.
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { journalAudit, televersement, utilisateur } from "@/lib/db/schema";
import { deposerDocument, MESSAGE_DEPOT_OK, TAILLE_MAX_DEPOT } from "@/lib/documents/depot";

const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(50, 1)]);
let uid: string;

beforeEach(async () => {
  await db.delete(televersement);
  await db.delete(utilisateur).where(eq(utilisateur.email, "depot@exemple.test"));
  const [u] = await db.insert(utilisateur).values({ email: "depot@exemple.test", nomAffiche: "Dépôt", hashMdp: "x" }).returning({ id: utilisateur.id });
  uid = u!.id;
});

const compter = async () => (await db.select().from(televersement)).length;

test("un dépôt crée un téléversement a_envoyer avec son auteur et journalise", async () => {
  const r = await deposerDocument(new File([PDF], "facture.pdf", { type: "application/pdf" }), uid);
  expect(r).toEqual({ ok: true, message: MESSAGE_DEPOT_OK });
  const [t] = await db.select().from(televersement);
  expect(t).toMatchObject({ origine: "depot", statut: "a_envoyer", creePar: uid, typeMime: "application/pdf" });
  const audit = await db.select().from(journalAudit).where(eq(journalAudit.action, "document.depose"));
  expect(audit.length).toBeGreaterThan(0);
  expect(JSON.stringify(audit)).not.toContain("facture");
});

test("deux dépôts du même fichier restent deux téléversements distincts", async () => {
  await deposerDocument(new File([PDF], "a.pdf", { type: "application/pdf" }), uid);
  await deposerDocument(new File([PDF], "a.pdf", { type: "application/pdf" }), uid);
  expect(await compter()).toBe(2);
});

test("un fichier de plus de 25 Mo est refusé sans rien écrire", async () => {
  const gros = new File([Buffer.concat([Buffer.from("%PDF"), Buffer.alloc(TAILLE_MAX_DEPOT)])], "gros.pdf", { type: "application/pdf" });
  const r = await deposerDocument(gros, uid);
  expect(r.ok).toBe(false);
  expect(await compter()).toBe(0);
});

test("un .exe renommé en .pdf est refusé (octets), comme un type non accepté", async () => {
  const exe = new File([Buffer.from("MZ\x90\x00\x03")], "virus.pdf", { type: "application/pdf" });
  expect((await deposerDocument(exe, uid)).ok).toBe(false);
  const txt = new File([PDF], "x.exe", { type: "application/x-msdownload" });
  expect((await deposerDocument(txt, uid)).ok).toBe(false);
  expect(await compter()).toBe(0);
});

test("une photo JPEG et une photo HEIC sont acceptées, pas une absence de fichier", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(8)]);
  expect((await deposerDocument(new File([jpeg], "p.jpg", { type: "image/jpeg" }), uid)).ok).toBe(true);
  expect((await deposerDocument(new File([heic], "p.heic", { type: "image/heic" }), uid)).ok).toBe(true);
  expect((await deposerDocument(null, uid)).ok).toBe(false);
  expect(await compter()).toBe(2);
});

test("sans type déclaré, les octets décident ; un mp4 déclaré HEIC est refusé", async () => {
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(8)]);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(8)]);
  expect((await deposerDocument(new File([heic], "p.heic", { type: "" }), uid)).ok).toBe(true);
  const [t] = await db.select().from(televersement);
  expect(t!.typeMime).toBe("image/heic");
  expect((await deposerDocument(new File([mp4], "v.heic", { type: "image/heic" }), uid)).ok).toBe(false);
  expect((await deposerDocument(new File([Buffer.from("MZ....")], "x", { type: "" }), uid)).ok).toBe(false);
  expect(await compter()).toBe(1);
});
