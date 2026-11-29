// Tests d'intégration de la règle « photo » : une image du Drive dont l'OCR a moins de 40 lettres ou chiffres est
// retirée de Paperless et de la base, jamais indexée ; les autres cas gardent leur comportement habituel.
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { document, fichierDrive, fragment, televersement } from "@/lib/db/schema";
import type { FichierDrive } from "@/lib/drive/decision";
import type { ClientDrive } from "@/lib/drive/client";
import { clientIaFactice } from "@/lib/ia/factices";
import { indexerSource, MESSAGE_PHOTO } from "@/lib/index/indexer";
import { ErreurPaperless, type ClientPaperless } from "@/lib/paperless/client";
import { clientPaperlessFactice } from "@/lib/paperless/factice";
import { listerErreurs } from "@/lib/documents/etat";
import { creerTacheSynchroDrive } from "@/worker/taches/synchro-drive";

let n = 0;
const facture = "Facture numéro 2026-117 de la société Dupont pour la fourniture de matériel de bureau, total à régler";
const supprimes: number[] = [];
const paperlessAvec = (contenu: string, supprimer?: () => Promise<void>): ClientPaperless => ({
  ...clientPaperlessFactice,
  lireDocument: async (id) => ({ id, titre: "t", contenu, typeMime: "image/jpeg", creeLe: null }),
  supprimerDocument: async (id) => {
    if (supprimer) await supprimer();
    supprimes.push(id);
  },
});

/** Crée document + téléversement (+ fichier Drive si origine drive), comme après un envoi réussi. */
async function creer(o: { origine: "drive" | "piece_jointe" | "depot"; mime: string; version?: string }) {
  n++;
  const version = o.version ?? "1";
  const [d] = await db.insert(document).values({ paperlessId: 5000 + n, titre: `Doc ${n}`, typeMime: o.mime, origine: o.origine }).returning();
  const driveId = `d${n}`;
  const [t] = await db
    .insert(televersement)
    .values({ origine: o.origine, origineId: o.origine === "drive" ? `${driveId}:${version}` : `x${n}`, nom: "n", typeMime: o.mime, statut: "termine", documentId: d!.id })
    .returning();
  if (o.origine === "drive") {
    await db.insert(fichierDrive).values({
      driveId, nom: "n.jpg", chemin: "n.jpg", typeMime: o.mime, version, modifieAt: new Date(), statut: "envoye", documentId: d!.id, vuAt: new Date(),
    });
  }
  return { doc: d!, t: t!, driveId };
}
const indexer = (id: string, p: ClientPaperless) => indexerSource({ type: "document", id }, { ia: clientIaFactice, paperless: p });
const docs = (id: string) => db.select().from(document).where(eq(document.id, id));

beforeEach(async () => {
  supprimes.length = 0;
  await db.delete(fragment);
  await db.delete(fichierDrive);
  await db.delete(televersement);
  await db.delete(document);
});

test("image Drive sans texte : supprimée de Paperless et de la base, fichier non pris en charge", async () => {
  const { doc, driveId } = await creer({ origine: "drive", mime: "image/jpeg" });
  expect(await indexer(doc.id, paperlessAvec("IMG_1234"))).toBe("photo");
  expect(supprimes).toEqual([doc.paperlessId]);
  expect(await docs(doc.id)).toHaveLength(0);
  expect(await db.select().from(fragment)).toHaveLength(0);
  expect(await db.select().from(televersement)).toHaveLength(0);
  const [f] = await db.select().from(fichierDrive).where(eq(fichierDrive.driveId, driveId));
  expect(f).toMatchObject({ statut: "non_pris_en_charge", erreur: MESSAGE_PHOTO, televersementId: null, documentId: null });
  const etat = await listerErreurs();
  expect(JSON.stringify(etat)).toContain(MESSAGE_PHOTO);
});

test("image Drive avec un scan (texte long) : indexée", async () => {
  const { doc } = await creer({ origine: "drive", mime: "image/png" });
  expect(await indexer(doc.id, paperlessAvec(facture))).toBe("indexe");
  expect(supprimes).toEqual([]);
  expect((await db.select().from(fragment)).length).toBeGreaterThan(0);
});

test("PDF Drive au texte vide : « vide », pas photo", async () => {
  const { doc } = await creer({ origine: "drive", mime: "application/pdf" });
  expect(await indexer(doc.id, paperlessAvec(""))).toBe("vide");
  expect(supprimes).toEqual([]);
  expect(await docs(doc.id)).toHaveLength(1);
});

test("image en pièce jointe sans texte : comportement habituel (indexée), conservée", async () => {
  const { doc } = await creer({ origine: "piece_jointe", mime: "image/jpeg" });
  expect(await indexer(doc.id, paperlessAvec("IMG_1"))).toBe("indexe");
  expect(supprimes).toEqual([]);
  expect(await docs(doc.id)).toHaveLength(1);
});

test("document partagé avec un autre téléversement : pas supprimé", async () => {
  const { doc } = await creer({ origine: "drive", mime: "image/jpeg" });
  await db.insert(televersement).values({ origine: "piece_jointe", origineId: "pj-partagee", nom: "n", typeMime: "image/jpeg", statut: "termine", documentId: doc.id });
  expect(await indexer(doc.id, paperlessAvec("IMG_1"))).toBe("indexe");
  expect(supprimes).toEqual([]);
  expect(await docs(doc.id)).toHaveLength(1);
  const [f] = await db.select().from(fichierDrive);
  expect(f!.statut).toBe("envoye");
});

test("Paperless en panne pendant la suppression : reporte, rien d'écrit", async () => {
  const { doc } = await creer({ origine: "drive", mime: "image/jpeg" });
  const p = paperlessAvec("IMG_1", async () => {
    throw new ErreurPaperless("panne", true, 503);
  });
  expect(await indexer(doc.id, p)).toBe("reporte");
  expect(await docs(doc.id)).toHaveLength(1);
  expect(await db.select().from(televersement)).toHaveLength(1);
  const [f] = await db.select().from(fichierDrive);
  expect(f).toMatchObject({ statut: "envoye", documentId: doc.id });
});

test("synchro suivante sur la même version : aucun nouveau téléversement ; nouvelle version : réévaluée", async () => {
  const { doc, driveId } = await creer({ origine: "drive", mime: "image/jpeg" });
  await indexer(doc.id, paperlessAvec("IMG_1"));
  const fichier: FichierDrive = { id: driveId, nom: "n.jpg", typeMime: "image/jpeg", md5: "m", version: "1", modifieAt: new Date(), taille: 10, parents: [] };
  let liste = [fichier];
  const client: ClientDrive = {
    async *listerFichiers() {
      for (const x of liste) yield x;
    },
    async lireDossier() {
      return null;
    },
    async telecharger(x) {
      return { contenu: Buffer.from(`c-${x.version}`), type: x.typeMime, nom: x.nom };
    },
  };
  const lancer = () => creerTacheSynchroDrive({ client: async () => client }).executer({ signal: new AbortController().signal });
  await lancer();
  expect(await db.select().from(televersement)).toHaveLength(0);
  liste = [{ ...fichier, version: "2" }];
  await lancer();
  const ts = await db.select().from(televersement);
  expect(ts.map((t) => t.origineId)).toEqual([`${driveId}:2`]);
});
