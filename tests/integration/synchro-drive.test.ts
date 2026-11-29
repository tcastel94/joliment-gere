// Tests d'intégration de la tâche synchro-drive avec un faux client Drive en mémoire.
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { document, fichierDrive, televersement } from "@/lib/db/schema";
import { ErreurDrive, ErreurJetonDrive, type ClientDrive } from "@/lib/drive/client";
import { MIME_DOSSIER, type FichierDrive } from "@/lib/drive/decision";
import { creerTacheSynchroDrive } from "@/worker/taches/synchro-drive";

const f = (p: Partial<FichierDrive> & { id: string }): FichierDrive => ({
  nom: `${p.id}.pdf`, typeMime: "application/pdf", md5: "m", version: "1", modifieAt: new Date("2026-01-01T00:00:00Z"), taille: 10, parents: [], ...p,
});

type Faux = { fichiers: FichierDrive[]; dossiersInconnus: Record<string, { id: string; nom: string; parents: string[] }>; telechargements: string[]; echecs: Record<string, ErreurDrive> };
function faux(): { client: ClientDrive; etat: Faux } {
  const etat: Faux = { fichiers: [], dossiersInconnus: {}, telechargements: [], echecs: {} };
  const client: ClientDrive = {
    async *listerFichiers() {
      for (const x of etat.fichiers) yield x;
    },
    async lireDossier(id) {
      return etat.dossiersInconnus[id] ?? null;
    },
    async telecharger(x) {
      etat.telechargements.push(x.id);
      const e = etat.echecs[x.id];
      if (e) throw e;
      return { contenu: Buffer.from(`contenu-${x.id}-${x.version}`), type: x.typeMime, nom: x.nom };
    },
  };
  return { client, etat };
}
const lancer = (client: ClientDrive | null, signal = new AbortController().signal) =>
  creerTacheSynchroDrive({ client: async () => client }).executer({ signal });

beforeEach(async () => {
  await db.delete(fichierDrive);
  await db.delete(televersement);
  await db.delete(document);
});

test("1er passage : téléversements, non pris en charge, dossiers ignorés, chemin reconstruit ; 2e passage sans effet", async () => {
  const { client, etat } = faux();
  etat.dossiersInconnus["P"] = { id: "P", nom: "Maison", parents: ["inaccessible"] };
  etat.fichiers = [
    f({ id: "dossier", nom: "Impôts", typeMime: MIME_DOSSIER, parents: ["P"] }),
    f({ id: "a", parents: ["dossier"] }),
    f({ id: "film", nom: "film.mp4", typeMime: "video/mp4", parents: ["P"] }),
  ];
  await lancer(client);
  const lignes = await db.select().from(fichierDrive).orderBy(fichierDrive.driveId);
  expect(lignes.map((l) => [l.driveId, l.statut])).toEqual([["a", "a_envoyer"], ["film", "non_pris_en_charge"]]);
  expect(lignes[0]!.chemin).toBe("Maison/Impôts/a.pdf");
  const ts = await db.select().from(televersement);
  expect(ts).toHaveLength(1);
  expect(ts[0]).toMatchObject({ origine: "drive", origineId: "a:1", statut: "a_envoyer" });
  expect(lignes[0]!.televersementId).toBe(ts[0]!.id);
  expect(etat.telechargements).toEqual(["a"]);

  await lancer(client);
  expect(await db.select().from(televersement)).toHaveLength(1);
  expect(etat.telechargements).toEqual(["a"]);
});

test("nouvelle version : nouveau téléversement ; une fois terminé, l'ancien document est marqué remplacé", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" })];
  await lancer(client);
  const [t1] = await db.select().from(televersement);
  const [d1] = await db.insert(document).values({ paperlessId: 1, titre: "a", typeMime: "application/pdf", origine: "drive" }).returning();
  await db.update(televersement).set({ statut: "termine", contenu: null, documentId: d1!.id }).where(eq(televersement.id, t1!.id));
  await lancer(client); // rapproche : fichier envoyé, document connu
  expect((await db.select().from(fichierDrive))[0]).toMatchObject({ statut: "envoye", documentId: d1!.id });

  etat.fichiers = [f({ id: "a", version: "2" })];
  await lancer(client);
  const ts = await db.select().from(televersement).orderBy(televersement.origineId);
  expect(ts.map((t) => t.origineId)).toEqual(["a:1", "a:2"]);
  expect((await db.select().from(fichierDrive))[0]).toMatchObject({ statut: "a_envoyer", version: "2", documentId: d1!.id });

  const [d2] = await db.insert(document).values({ paperlessId: 2, titre: "a", typeMime: "application/pdf", origine: "drive" }).returning();
  await db.update(televersement).set({ statut: "termine", contenu: null, documentId: d2!.id }).where(eq(televersement.origineId, "a:2"));
  await lancer(client);
  expect((await db.select().from(fichierDrive))[0]).toMatchObject({ statut: "envoye", documentId: d2!.id });
  const docs = await db.select().from(document).orderBy(document.paperlessId);
  expect(docs[0]!.remplacePar).toBe(d2!.id);
  expect(docs[1]!.remplacePar).toBeNull();
});

test("403 sur un fichier : erreur fixe, les autres continuent ; panne temporaire : arrêt sans rien marquer", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" }), f({ id: "b" }), f({ id: "c" })];
  etat.echecs["a"] = new ErreurDrive("x", false, 403);
  await lancer(client);
  const l = await db.select().from(fichierDrive).orderBy(fichierDrive.driveId);
  expect(l.map((x) => x.statut)).toEqual(["erreur", "a_envoyer", "a_envoyer"]);
  expect(l[0]!.erreur).toBe("Google Drive refuse l'accès à ce fichier ou il n'existe plus.");

  await db.delete(fichierDrive);
  await db.delete(televersement);
  etat.echecs = { b: new ErreurDrive("x", true, 503) };
  await expect(lancer(client)).rejects.toThrow("Google Drive injoignable : synchronisation reportée");
  expect((await db.select().from(fichierDrive)).map((x) => x.driveId)).toEqual(["a"]); // c jamais atteint, b non marqué
});

test("client absent : rien ; signal déclenché : aucune écriture", async () => {
  await lancer(null);
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" })];
  const c = new AbortController();
  c.abort();
  await lancer(client, c.signal);
  expect(await db.select().from(fichierDrive)).toHaveLength(0);
});

const terminer = async (origineId: string, paperlessId: number) => {
  const [d] = await db.insert(document).values({ paperlessId, titre: origineId, typeMime: "application/pdf", origine: "drive" }).returning();
  await db.update(televersement).set({ statut: "termine", contenu: null, documentId: d!.id }).where(eq(televersement.origineId, origineId));
  return d!;
};

test("v2 en 403 : le fichier reste en erreur aux passages suivants, jamais envoye ; v1 reste le document courant", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" })];
  await lancer(client);
  const d1 = await terminer("a:1", 1);
  await lancer(client);
  etat.fichiers = [f({ id: "a", version: "2" })];
  etat.echecs["a"] = new ErreurDrive("x", false, 403);
  await lancer(client);
  await lancer(client);
  await lancer(client);
  const [l] = await db.select().from(fichierDrive);
  expect(l).toMatchObject({ statut: "erreur", version: "2", televersementId: null, documentId: d1.id });
  expect(l!.erreur).toBe("Google Drive refuse l'accès à ce fichier ou il n'existe plus.");
  expect((await db.select().from(document))[0]!.remplacePar).toBeNull();
});

test("deux versions rapprochées : d1 → d2 → d3, un seul document courant", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" })];
  await lancer(client);
  const d1 = await terminer("a:1", 1);
  await lancer(client);
  etat.fichiers = [f({ id: "a", version: "2" })];
  await lancer(client); // t2 en file
  etat.fichiers = [f({ id: "a", version: "3" })];
  await lancer(client); // t3 en file avant que t2 soit terminé
  const d2 = await terminer("a:2", 2);
  await lancer(client);
  expect((await db.select().from(fichierDrive))[0]).toMatchObject({ statut: "a_envoyer" }); // t3 pas encore terminé
  const d3 = await terminer("a:3", 3);
  await lancer(client);
  expect((await db.select().from(fichierDrive))[0]).toMatchObject({ statut: "envoye", documentId: d3.id });
  const docs = await db.select().from(document);
  const parId = new Map(docs.map((d) => [d.id, d.remplacePar]));
  expect(parId.get(d1.id)).toBe(d2.id);
  expect(parId.get(d2.id)).toBe(d3.id);
  expect(parId.get(d3.id)).toBeNull();
});

test("limite de débit : arrêt sans rien marquer ; document Google trop gros : non pris en charge ; échec du jeton : arrêt", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" }), f({ id: "b" })];
  etat.echecs["a"] = new ErreurDrive("x", true, 403, "rateLimitExceeded");
  await expect(lancer(client)).rejects.toThrow("Google Drive injoignable : synchronisation reportée");
  expect(await db.select().from(fichierDrive)).toHaveLength(0);

  etat.echecs = { a: new ErreurDrive("x", false, 403, "exportSizeLimitExceeded") };
  await lancer(client);
  const [a] = await db.select().from(fichierDrive).where(eq(fichierDrive.driveId, "a"));
  expect(a).toMatchObject({ statut: "non_pris_en_charge", erreur: "Document Google trop volumineux pour l'export (limite de Google)." });

  await db.delete(fichierDrive);
  etat.echecs = { a: new ErreurJetonDrive("x", false, 400) };
  await expect(lancer(client)).rejects.toBeInstanceOf(ErreurJetonDrive);
  expect(await db.select().from(fichierDrive)).toHaveLength(0);
});

test("erreur de téléchargement : nouvel essai après 24 h", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" })];
  etat.echecs["a"] = new ErreurDrive("x", false, 404);
  await lancer(client);
  etat.echecs = {};
  await lancer(client);
  expect((await db.select().from(fichierDrive))[0]!.statut).toBe("erreur");
  await db.update(fichierDrive).set({ erreurAt: new Date(Date.now() - 25 * 3600_000) });
  await lancer(client);
  expect((await db.select().from(fichierDrive))[0]).toMatchObject({ statut: "a_envoyer", erreur: null });
});

test("Drive injoignable pendant la liste : le passage échoue avec un message fixe, rien n'est marqué", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" }), f({ id: "b" })];
  client.listerFichiers = async function* () {
    yield etat.fichiers[0]!;
    throw new ErreurDrive("Google Drive est injoignable.", true);
  };
  await expect(lancer(client)).rejects.toThrow(new Error("Google Drive injoignable : synchronisation reportée"));
  const lignes = await db.select().from(fichierDrive);
  expect(lignes.map((l) => [l.driveId, l.statut])).toEqual([["a", "a_envoyer"]]); // a traité avant la panne, b jamais vu
});

test("panne pendant un arrêt du worker : simple retour, sans erreur", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" })];
  const c = new AbortController();
  client.telecharger = async () => {
    c.abort();
    throw new ErreurDrive("x", true);
  };
  await expect(lancer(client, c.signal)).resolves.toBeUndefined();
  expect(await db.select().from(fichierDrive)).toHaveLength(0);
});

test("version courante en échec alors qu'une version intermédiaire est en file : chaînage fait avant l'erreur", async () => {
  const { client, etat } = faux();
  etat.fichiers = [f({ id: "a" })];
  await lancer(client);
  const d1 = await terminer("a:1", 1);
  await lancer(client);
  etat.fichiers = [f({ id: "a", version: "2" })];
  await lancer(client); // v2 en file
  etat.fichiers = [f({ id: "a", version: "3" })];
  await lancer(client); // v3 en file
  await db.update(televersement).set({ statut: "echec" }).where(eq(televersement.origineId, "a:3"));
  await lancer(client);
  // v2 encore en file : le fichier attend (il n'est pas encore « en erreur »).
  expect((await db.select().from(fichierDrive))[0]).toMatchObject({ statut: "a_envoyer" });
  const d2 = await terminer("a:2", 2);
  await lancer(client);
  const [l] = await db.select().from(fichierDrive);
  expect(l).toMatchObject({ statut: "erreur", erreur: "Paperless n'a pas pu recevoir ce fichier." });
  const parId = new Map((await db.select().from(document)).map((d) => [d.id, d.remplacePar]));
  expect(parId.get(d1.id)).toBe(d2.id); // d1 n'est plus courant
  expect(parId.get(d2.id)).toBeNull();
});
