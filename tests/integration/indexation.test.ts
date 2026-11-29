// Tests d'intégration de l'indexation vectorielle : fragments et vecteurs, idempotence, mails écartés, documents
// remplacés, Ollama ou Paperless en panne, source empoisonnée isolée.
import { and, eq, isNull, sql } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { db } from "@/lib/db";
import { document, fragment, mail } from "@/lib/db/schema";
import { clientIaFactice } from "@/lib/ia/factices";
import { DIMENSION_EMBEDDING, ErreurIaIndisponible, ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";
import { indexerSource } from "@/lib/index/indexer";
import { ErreurPaperless, type ClientPaperless } from "@/lib/paperless/client";
import { clientPaperlessFactice } from "@/lib/paperless/factice";
import { creerTacheIndexation, MESSAGE_INDEXATION_OLLAMA, MESSAGE_INDEXATION_PAPERLESS } from "@/worker/taches/indexation";

let n = 0;
const long = (mots: number) => Array.from({ length: mots }, (_, i) => `terme${i}`).join(" ");
async function creerMail(o: { statut?: "foyer" | "ecarte"; texte?: string } = {}) {
  n++;
  const [m] = await db
    .insert(mail)
    .values({ gmMsgid: `ix${n}`, uid: n, filId: "f", expediteur: "a@exemple.test", objet: "Objet", texte: o.texte ?? long(600), statut: o.statut ?? "foyer", dateMail: new Date() })
    .returning();
  return m!.id;
}
async function creerDocument(o: { texte?: string; remplace?: boolean } = {}) {
  n++;
  const [d] = await db
    .insert(document)
    .values({ paperlessId: 1000 + n, titre: `Doc ${n}`, typeMime: "text/plain", origine: "depot", remplacePar: o.remplace ? crypto.randomUUID() : null })
    .returning();
  return d!.id;
}
const fragmentsDeMail = (id: string) => db.select().from(fragment).where(eq(fragment.mailId, id));
const fragmentsDeDoc = (id: string) => db.select().from(fragment).where(eq(fragment.documentId, id));
const mailDe = async (id: string) => (await db.select().from(mail).where(eq(mail.id, id)))[0]!;
const docDe = async (id: string) => (await db.select().from(document).where(eq(document.id, id)))[0]!;
const paperlessAvec = (contenu: string | Error): ClientPaperless => ({
  ...clientPaperlessFactice,
  lireDocument: async (id) => {
    if (contenu instanceof Error) throw contenu;
    return { id, titre: "t", contenu, typeMime: "text/plain", creeLe: null };
  },
});
const lancer = (o: { ia?: ClientIa; paperless?: ClientPaperless | null } = {}) =>
  creerTacheIndexation({ ia: () => o.ia ?? clientIaFactice, paperless: async () => (o.paperless === undefined ? paperlessAvec(long(300)) : o.paperless) }).executer({
    signal: new AbortController().signal,
  });
const deps = { ia: clientIaFactice, paperless: paperlessAvec(long(300)) };

beforeEach(async () => {
  await db.delete(fragment);
  await db.delete(document);
  await db.delete(mail);
});

test("mail foyer : N fragments avec vecteurs de 1 024 dimensions, indexe_at posé", async () => {
  const id = await creerMail();
  expect(await indexerSource({ type: "mail", id }, deps)).toBe("indexe");
  const fr = await fragmentsDeMail(id);
  expect(fr.length).toBeGreaterThan(1);
  expect(fr.map((f) => f.position).sort((a, b) => a - b)).toEqual(fr.map((_, i) => i));
  for (const f of fr) {
    expect(f.vecteur).toHaveLength(DIMENSION_EMBEDDING);
    expect(f.sourceType).toBe("mail");
    expect(f.dateSource).not.toBeNull();
  }
  expect(fr[0]!.texte.startsWith("De : a@exemple.test | Objet : Objet")).toBe(true);
  expect((await mailDe(id)).indexeAt).not.toBeNull();
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(fragment).where(sql`recherche @@ plainto_tsquery('french', 'terme5')`);
  expect(r!.n).toBeGreaterThan(0);
});

test("réindexer ne double pas les fragments", async () => {
  const id = await creerMail();
  await indexerSource({ type: "mail", id }, deps);
  const avant = (await fragmentsDeMail(id)).length;
  await indexerSource({ type: "mail", id }, deps);
  expect((await fragmentsDeMail(id)).length).toBe(avant);
});

test("un mail écarté n'est jamais indexé", async () => {
  const id = await creerMail({ statut: "ecarte" });
  await lancer();
  expect(await fragmentsDeMail(id)).toHaveLength(0);
  expect((await mailDe(id)).indexeAt).toBeNull();
  await indexerSource({ type: "mail", id }, deps);
  expect(await fragmentsDeMail(id)).toHaveLength(0);
});

test("un mail devenu écarté perd ses fragments à la passe suivante", async () => {
  const id = await creerMail();
  await lancer();
  expect((await fragmentsDeMail(id)).length).toBeGreaterThan(0);
  await db.update(mail).set({ statut: "ecarte" }).where(eq(mail.id, id));
  await lancer();
  expect(await fragmentsDeMail(id)).toHaveLength(0);
  expect((await mailDe(id)).indexeAt).toBeNull();
});

test("document indexé par la tâche ; document remplacé : fragments supprimés, plus indexé", async () => {
  const id = await creerDocument();
  await lancer();
  expect((await fragmentsDeDoc(id)).length).toBeGreaterThan(0);
  expect((await docDe(id)).indexeAt).not.toBeNull();
  await db.update(document).set({ remplacePar: crypto.randomUUID(), indexeAt: null }).where(eq(document.id, id));
  await lancer();
  expect(await fragmentsDeDoc(id)).toHaveLength(0);
  expect(await indexerSource({ type: "document", id }, deps)).toBe("vide");
  expect(await fragmentsDeDoc(id)).toHaveLength(0);
});

test("document au texte vide : « vide », indexe_at posé, aucun fragment", async () => {
  const id = await creerDocument();
  expect(await indexerSource({ type: "document", id }, { ia: clientIaFactice, paperless: paperlessAvec("  \n ") })).toBe("vide");
  expect((await docDe(id)).indexeAt).not.toBeNull();
  expect(await fragmentsDeDoc(id)).toHaveLength(0);
});

test("Paperless non configuré ou panne temporaire : « reporte », indexe_at reste null", async () => {
  const id = await creerDocument();
  expect(await indexerSource({ type: "document", id }, { ia: clientIaFactice, paperless: null })).toBe("reporte");
  expect(
    await indexerSource({ type: "document", id }, { ia: clientIaFactice, paperless: paperlessAvec(new ErreurPaperless("x", true, 503)) }),
  ).toBe("reporte");
  expect((await docDe(id)).indexeAt).toBeNull();
});

test("Paperless en panne temporaire pendant la tâche : mails indexés, puis échec avec message fixe", async () => {
  const d = await creerDocument();
  const m = await creerMail();
  await expect(lancer({ paperless: paperlessAvec(new ErreurPaperless("x", true)) })).rejects.toThrow(MESSAGE_INDEXATION_PAPERLESS);
  expect((await mailDe(m)).indexeAt).not.toBeNull();
  expect((await docDe(d)).indexeAt).toBeNull();
});

test("Paperless non configuré : pas d'échec, document laissé non indexé", async () => {
  const d = await creerDocument();
  await lancer({ paperless: null });
  expect((await docDe(d)).indexeAt).toBeNull();
});

test("IA en panne : indexe_at reste null, aucun fragment, la tâche échoue avec le message fixe", async () => {
  const id = await creerMail();
  const panne: ClientIa = { ...clientIaFactice, incorporer: async () => Promise.reject(new ErreurIaIndisponible()) };
  await expect(indexerSource({ type: "mail", id }, { ia: panne, paperless: null })).rejects.toThrow(ErreurIaIndisponible);
  await expect(lancer({ ia: panne })).rejects.toThrow(MESSAGE_INDEXATION_OLLAMA);
  expect((await mailDe(id)).indexeAt).toBeNull();
  expect((await mailDe(id)).essaisIndex).toBe(0);
  expect(await fragmentsDeMail(id)).toHaveLength(0);
});

test("IA en panne : le nettoyage des mails écartés a quand même lieu", async () => {
  const id = await creerMail();
  await lancer();
  await db.update(mail).set({ statut: "ecarte" }).where(eq(mail.id, id));
  await creerMail();
  const panne: ClientIa = { ...clientIaFactice, incorporer: async () => Promise.reject(new ErreurIaIndisponible()) };
  await expect(lancer({ ia: panne })).rejects.toThrow(MESSAGE_INDEXATION_OLLAMA);
  expect(await fragmentsDeMail(id)).toHaveLength(0);
});

test("source empoisonnée : isolée, 3 essais puis erreur_index et plus sélectionnée ; les autres sont indexées", async () => {
  const mauvais = await creerMail({ texte: "poison" });
  const bon = await creerMail();
  const ia: ClientIa = {
    ...clientIaFactice,
    incorporer: async (t, s) => {
      if (t.some((x) => x.includes("poison"))) throw new ErreurIaReponseInvalide();
      return clientIaFactice.incorporer(t, s);
    },
  };
  await lancer({ ia });
  expect(await mailDe(bon)).toMatchObject({ erreurIndex: null });
  expect((await mailDe(bon)).indexeAt).not.toBeNull();
  expect(await mailDe(mauvais)).toMatchObject({ essaisIndex: 1, erreurIndex: null, indexeAt: null });
  await lancer({ ia });
  await lancer({ ia });
  const m = await mailDe(mauvais);
  expect(m).toMatchObject({ essaisIndex: 3, indexeAt: null });
  expect(m.erreurIndex).toBeTruthy();
  await lancer({ ia });
  expect((await mailDe(mauvais)).essaisIndex).toBe(3);
  expect(await fragmentsDeMail(mauvais)).toHaveLength(0);
});

test("au plus 50 sources par exécution, plus récentes d'abord ; incorporation par paquets de 16", async () => {
  for (let i = 0; i < 52; i++) await creerMail({ texte: "court" });
  const incorporer = vi.fn(clientIaFactice.incorporer);
  await lancer({ ia: { ...clientIaFactice, incorporer } });
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(mail).where(and(eq(mail.statut, "foyer"), isNull(mail.indexeAt)));
  expect(r!.n).toBe(2);
  const grosPaquet = await creerMail({ texte: long(8000) });
  incorporer.mockClear();
  await indexerSource({ type: "mail", id: grosPaquet }, { ia: { ...clientIaFactice, incorporer }, paperless: null });
  for (const [textes] of incorporer.mock.calls) expect(textes.length).toBeLessThanOrEqual(16);
  expect(incorporer.mock.calls.length).toBeGreaterThan(1);
});

test("Paperless non configuré : 60 documents récents n'affament pas les 10 mails plus anciens", async () => {
  const ancien = new Date(Date.now() - 86_400_000 * 30);
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) {
    const id = await creerMail({ texte: "court" });
    await db.update(mail).set({ dateMail: ancien }).where(eq(mail.id, id));
    ids.push(id);
  }
  for (let i = 0; i < 60; i++) await creerDocument();
  await lancer({ paperless: null });
  for (const id of ids) expect((await mailDe(id)).indexeAt).not.toBeNull();
});

test("signal déclenché : la tâche s'arrête sans rien indexer", async () => {
  const id = await creerMail();
  const c = new AbortController();
  c.abort();
  await creerTacheIndexation({ ia: () => clientIaFactice, paperless: async () => null }).executer({ signal: c.signal });
  expect((await mailDe(id)).indexeAt).toBeNull();
});

test("document : la date lue chez Paperless devient date_document et la date des fragments", async () => {
  const id = await creerDocument();
  const cree = new Date("2026-03-14T00:00:00Z");
  const paperless: ClientPaperless = {
    ...clientPaperlessFactice,
    lireDocument: async (pid) => ({ id: pid, titre: "t", contenu: long(300), typeMime: "text/plain", creeLe: cree }),
  };
  expect(await indexerSource({ type: "document", id }, { ia: clientIaFactice, paperless })).toBe("indexe");
  expect((await docDe(id)).dateDocument).toEqual(cree);
  const fr = await fragmentsDeDoc(id);
  expect(fr.length).toBeGreaterThan(0);
  for (const f of fr) expect(f.dateSource).toEqual(cree);
});

test("document sans date chez Paperless : date_document existante conservée", async () => {
  const id = await creerDocument();
  const connue = new Date("2026-02-01T00:00:00Z");
  await db.update(document).set({ dateDocument: connue }).where(eq(document.id, id));
  await indexerSource({ type: "document", id }, deps);
  expect((await docDe(id)).dateDocument).toEqual(connue);
  for (const f of await fragmentsDeDoc(id)) expect(f.dateSource).toEqual(connue);
});
