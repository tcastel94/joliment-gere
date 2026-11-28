// Tests d'intégration de la file d'envoi vers Paperless : cycle de vie d'un téléversement, doublons, erreurs
// temporaires et définitives, blocage en « en_cours », client absent. Faux ClientPaperless en mémoire.
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { document, mail, pieceJointe, televersement } from "@/lib/db/schema";
import { ErreurPaperless, type ClientPaperless } from "@/lib/paperless/client";
import { ajouterTeleversement, creerTacheEnvoiPaperless } from "@/worker/taches/envoi-paperless";

type Etat = Awaited<ReturnType<ClientPaperless["etatTeleversement"]>>;

/** Faux client : chaque envoi reçoit un uuid ; `etat` décide de la réponse d'interrogation. */
function fauxClient(opts: { etat?: (uuid: string) => Etat; erreurEnvoi?: Error } = {}) {
  const envoyes: string[] = [];
  const client: ClientPaperless = {
    async televerser(f) {
      if (opts.erreurEnvoi) throw opts.erreurEnvoi;
      envoyes.push(f.nom);
      return `tache-${envoyes.length}`;
    },
    async etatTeleversement(uuid) {
      return opts.etat ? opts.etat(uuid) : { etat: "reussi", documentId: 42 };
    },
    async lireDocument() {
      throw new Error("non utilisé");
    },
    async telechargerOriginal() {
      throw new Error("non utilisé");
    },
  };
  return { client, envoyes };
}

const signal = () => new AbortController().signal;
const lancer = (client: ClientPaperless | null, maintenant?: () => Date) =>
  creerTacheEnvoiPaperless({ client: async () => client, maintenant }).executer({ signal: signal() });

const ajouter = (origineId: string, origine: "piece_jointe" | "drive" | "depot" = "depot", contenu = "abc") =>
  ajouterTeleversement({ origine, origineId, nom: `${origineId}.pdf`, typeMime: "application/pdf", contenu: Buffer.from(contenu) });

beforeEach(async () => {
  await db.delete(televersement);
  await db.delete(document);
  await db.delete(pieceJointe);
  await db.delete(mail);
});

test("un téléversement passe a_envoyer → en_cours → termine et crée un document", async () => {
  const id = await ajouter("d1");
  const { client, envoyes } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  await lancer(client);
  const [enCours] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(envoyes).toHaveLength(1);
  expect(enCours).toMatchObject({ statut: "en_cours", tachePaperless: "tache-1" });

  await lancer(fauxClient({ etat: () => ({ etat: "reussi", documentId: 42 }) }).client);
  const [fini] = await db.select().from(televersement).where(eq(televersement.id, id));
  const docs = await db.select().from(document);
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({ paperlessId: 42, origine: "depot", typeMime: "application/pdf" });
  expect(fini).toMatchObject({ statut: "termine", contenu: null, documentId: docs[0]!.id });
});

test("deux fichiers identiques (doublon Paperless) : un seul document, deux téléversements termine", async () => {
  const a = await ajouter("d1");
  const b = await ajouter("d2");
  const etats: Record<string, Etat> = {
    "tache-1": { etat: "reussi", documentId: 7 },
    "tache-2": { etat: "doublon", documentId: 7 },
  };
  const { client } = fauxClient({ etat: (u) => etats[u]! });
  await lancer(client); // envoie les deux
  await lancer(client); // les interroge
  const docs = await db.select().from(document);
  expect(docs).toHaveLength(1);
  const ts = await db.select().from(televersement);
  expect(ts.map((t) => t.statut)).toEqual(["termine", "termine"]);
  expect(ts.map((t) => t.documentId)).toEqual([docs[0]!.id, docs[0]!.id]);
  expect([a, b]).toHaveLength(2);
});

test("erreur temporaire : statut inchangé, essais = 1, erreur renseignée, aucun document", async () => {
  const id = await ajouter("d1");
  await lancer(fauxClient({ erreurEnvoi: new ErreurPaperless("réseau", true) }).client);
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "a_envoyer", essais: 1 });
  expect(t!.erreur).toBeTruthy();
  expect(t!.contenu).not.toBeNull();
  expect(await db.select().from(document)).toHaveLength(0);
});

test("10e échec temporaire : le téléversement passe en echec, contenu conservé", async () => {
  const id = await ajouter("d1");
  const { client } = fauxClient({ erreurEnvoi: new ErreurPaperless("réseau", true) });
  for (let i = 0; i < 9; i++) await lancer(client);
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "a_envoyer", essais: 9 });
  await lancer(client);
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "echec", essais: 10 });
  expect(t!.contenu).not.toBeNull();
});

test("erreur définitive : echec immédiat", async () => {
  await ajouter("d1");
  await lancer(fauxClient({ erreurEnvoi: new ErreurPaperless("refusé", false) }).client);
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "echec", essais: 1 });
});

test("Paperless signale un échec de traitement : echec", async () => {
  await ajouter("d1");
  const { client } = fauxClient({ etat: () => ({ etat: "echec", raison: "illisible" }) });
  await lancer(client);
  await lancer(client);
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "echec" });
});

test("client null : rien ne change", async () => {
  await ajouter("d1");
  await lancer(null);
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "a_envoyer", essais: 0, erreur: null });
});

test("une pièce jointe acceptée passe à envoyee, sans contenu", async () => {
  const [m] = await db.insert(mail).values({ gmMsgid: "g1", uid: 1, filId: "f" }).returning();
  const [pj] = await db
    .insert(pieceJointe)
    .values({ mailId: m!.id, nom: "a.pdf", typeMime: "application/pdf", taille: 3, sha256: "x", contenu: Buffer.from("abc"), statut: "a_envoyer" })
    .returning();
  await ajouter(pj!.id, "piece_jointe");
  const { client } = fauxClient();
  await lancer(client);
  await lancer(client);
  const [apres] = await db.select().from(pieceJointe).where(eq(pieceJointe.id, pj!.id));
  expect(apres).toMatchObject({ statut: "envoyee", contenu: null });
});

test("ajouterTeleversement est un upsert sur (origine, origine_id)", async () => {
  const a = await ajouter("d1");
  const b = await ajouter("d1");
  expect(b).toBe(a);
  expect(await db.select().from(televersement)).toHaveLength(1);
});

test("une panne sur un élément n'empêche pas les autres", async () => {
  await ajouter("d1");
  await ajouter("d2");
  let appels = 0;
  const { client } = fauxClient();
  client.televerser = async () => {
    appels++;
    if (appels === 1) throw new ErreurPaperless("réseau", true);
    return "tache-ok";
  };
  await lancer(client);
  const statuts = (await db.select().from(televersement)).map((t) => t.statut).sort();
  expect(statuts).toEqual(["a_envoyer", "en_cours"]);
});

test("en_cours depuis plus d'une heure sans réponse définitive : retour à a_envoyer, essais + 1", async () => {
  const id = await ajouter("d1");
  const t0 = new Date("2026-11-28T10:00:00Z");
  const { client } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  await lancer(client, () => t0); // envoi à t0
  await lancer(client, () => new Date(t0.getTime() + 59 * 60_000));
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "en_cours", essais: 0 });

  await lancer(client, () => new Date(t0.getTime() + 61 * 60_000));
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "a_envoyer", essais: 1, tachePaperless: null });
  expect(t!.erreur).toBeTruthy();
});

test("signal déjà déclenché : rien n'est envoyé", async () => {
  await ajouter("d1");
  const ctrl = new AbortController();
  ctrl.abort();
  const { client, envoyes } = fauxClient();
  await creerTacheEnvoiPaperless({ client: async () => client }).executer({ signal: ctrl.signal });
  expect(envoyes).toHaveLength(0);
});
