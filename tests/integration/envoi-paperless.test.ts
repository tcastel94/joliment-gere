// Tests d'intégration de la file d'envoi vers Paperless : cycle de vie d'un téléversement, doublons, erreurs
// temporaires et définitives, blocage en « en_cours », client absent. Faux ClientPaperless en mémoire.
import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { db } from "@/lib/db";
import { document, mail, pieceJointe, televersement } from "@/lib/db/schema";
import { ErreurPaperless, type ClientPaperless } from "@/lib/paperless/client";
import { ajouterTeleversement } from "@/lib/documents/televersement";
import { appliquerDecision } from "@/lib/mails/tri";
import { creerTacheEnvoiPaperless } from "@/worker/taches/envoi-paperless";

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
    async supprimerDocument() {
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
  const ts = await db.select().from(televersement).orderBy(televersement.origineId);
  expect(ts.map((t) => t.statut)).toEqual(["termine", "termine"]);
  expect(ts.map((t) => t.documentId)).toEqual([docs[0]!.id, docs[0]!.id]);
  expect([a, b]).toHaveLength(2);
});

test("erreur temporaire : statut inchangé, essais = 0, erreur renseignée, aucun document", async () => {
  const id = await ajouter("d1");
  await expect(lancer(fauxClient({ erreurEnvoi: new ErreurPaperless("réseau", true) }).client)).rejects.toThrow(
    "Paperless injoignable : envoi reporté",
  );
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "a_envoyer", essais: 0 });
  expect(t!.erreur).toBeTruthy();
  expect(t!.contenu).not.toBeNull();
  expect(await db.select().from(document)).toHaveLength(0);
});

test("erreur définitive : echec immédiat", async () => {
  await ajouter("d1");
  await lancer(fauxClient({ erreurEnvoi: new ErreurPaperless("refusé", false) }).client);
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "echec", essais: 1 });
});

test("tâche Paperless en échec 10 fois : retour à a_envoyer puis echec au 10e, contenu conservé", async () => {
  const id = await ajouter("d1");
  const { client } = fauxClient({ etat: () => ({ etat: "echec", raison: "illisible" }) });
  for (let i = 0; i < 9; i++) {
    await lancer(client); // envoi (ou renvoi)
    await lancer(client); // interrogation : échec
  }
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "a_envoyer", essais: 9 });
  await lancer(client);
  await lancer(client);
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "echec", essais: 10 });
  expect(t!.contenu).not.toBeNull();
});

test("panne 502 sur 12 passages : toujours a_envoyer, essais 0, erreur notée, un seul appel par passage", async () => {
  await ajouter("d1");
  await ajouter("d2");
  let appels = 0;
  const { client } = fauxClient();
  client.televerser = async () => {
    appels++;
    throw new ErreurPaperless("Paperless a répondu 502.", true, 502);
  };
  for (let i = 0; i < 12; i++) await expect(lancer(client)).rejects.toThrow("Paperless injoignable : envoi reporté");
  expect(appels).toBe(12);
  const ts = await db.select().from(televersement);
  for (const t of ts) {
    expect(t).toMatchObject({ statut: "a_envoyer", essais: 0 });
    expect(t.contenu).not.toBeNull();
  }
  expect(ts.filter((t) => t.erreur).length).toBe(1); // le second n'a pas été touché : passage arrêté
});

test("403 (configuration) : même comportement, jamais d'echec", async () => {
  await ajouter("d1");
  const { client } = fauxClient({ erreurEnvoi: new ErreurPaperless("Paperless a répondu 403.", false, 403) });
  for (let i = 0; i < 12; i++) {
    await expect(lancer(client)).rejects.toThrow("Paperless refuse l'accès : vérifier la configuration");
  }
  const [t] = await db.select().from(televersement);
  expect(t).toMatchObject({ statut: "a_envoyer", essais: 0 });
  expect(t!.erreur).toContain("configuration");
});

test("panne pendant l'interrogation : reste en_cours, erreur notée, maj_at inchangé, passage arrêté", async () => {
  const id = await ajouter("d1");
  await lancer(fauxClient({ etat: () => ({ etat: "en_cours" }) }).client);
  const [avant] = await db.select().from(televersement).where(eq(televersement.id, id));
  const { client } = fauxClient();
  let interrogations = 0;
  client.etatTeleversement = async () => {
    interrogations++;
    throw new ErreurPaperless("Paperless a répondu 503.", true, 503);
  };
  await ajouter("d2");
  await expect(lancer(client)).rejects.toThrow("Paperless injoignable : envoi reporté");
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(interrogations).toBe(1);
  expect(t).toMatchObject({ statut: "en_cours", essais: 0 });
  expect(t!.erreur).toBeTruthy();
  expect(t!.majAt).toEqual(avant!.majAt);
  expect((await db.select().from(televersement).where(eq(televersement.origineId, "d2")))[0]!.statut).toBe("a_envoyer");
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

test("contre-pression : jamais plus de 20 fichiers en attente chez Paperless, les suivants patientent", async () => {
  for (let i = 0; i < 30; i++) await ajouter(`d${String(i).padStart(2, "0")}`);
  const { client, envoyes } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  await lancer(client);
  await lancer(client);
  await lancer(client);
  const lignes = await db.select().from(televersement);
  expect(envoyes).toHaveLength(20);
  expect(lignes.filter((l) => l.statut === "en_cours")).toHaveLength(20);
  expect(lignes.filter((l) => l.statut === "a_envoyer")).toHaveLength(10);
});

test("contre-pression : une place rendue par Paperless est aussitôt réutilisée", async () => {
  for (let i = 0; i < 22; i++) await ajouter(`d${String(i).padStart(2, "0")}`);
  // Paperless ne rend que la première tâche ; les autres restent en file chez lui.
  const { client, envoyes } = fauxClient({ etat: (uuid) => (uuid === "tache-1" ? { etat: "reussi", documentId: 7 } : { etat: "en_cours" }) });
  await lancer(client); // 20 envois
  await lancer(client); // tache-1 terminée → 1 place → 1 envoi
  const lignes = await db.select().from(televersement);
  expect(envoyes).toHaveLength(21);
  expect(lignes.filter((l) => l.statut === "termine")).toHaveLength(1);
  expect(lignes.filter((l) => l.statut === "en_cours")).toHaveLength(20);
  expect(lignes.filter((l) => l.statut === "a_envoyer")).toHaveLength(1);
});

/** Lance un passage à plusieurs tours, avec une pause factice (comptée, jamais attendue). */
function lancerEnTours(client: ClientPaperless, nombreMax: number) {
  const pauses: number[] = [];
  const passage = creerTacheEnvoiPaperless({
    client: async () => client,
    tours: { nombreMax, pauseMs: 5_000, attendre: async (ms) => void pauses.push(ms) },
  }).executer({ signal: signal() });
  return { passage, pauses };
}

test("plusieurs tours par passage : quand Paperless rend vite, les places libérées sont réutilisées sans attendre le passage suivant", async () => {
  for (let i = 0; i < 50; i++) await ajouter(`d${String(i).padStart(2, "0")}`);
  const { client, envoyes } = fauxClient(); // Paperless répond « réussi » dès la première interrogation
  const { passage, pauses } = lancerEnTours(client, 6);
  await passage;
  const lignes = await db.select().from(televersement);
  // Tour 1 : 20 envois ; tour 2 : 20 rendus, 20 envois ; tour 3 : 20 rendus, 10 envois ; tour 4 : 10 rendus, fin.
  expect(envoyes).toHaveLength(50);
  expect(lignes.filter((l) => l.statut === "termine")).toHaveLength(50);
  expect(pauses).toEqual([5_000, 5_000, 5_000]); // arrêt dès que tout est rendu, sans épuiser les 6 tours
});

test("plusieurs tours par passage : si Paperless ne rend rien, le plafond de 20 tient pendant tout le passage", async () => {
  for (let i = 0; i < 30; i++) await ajouter(`d${String(i).padStart(2, "0")}`);
  const { client, envoyes } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  await lancerEnTours(client, 6).passage;
  const lignes = await db.select().from(televersement);
  expect(envoyes).toHaveLength(20);
  expect(lignes.filter((l) => l.statut === "en_cours")).toHaveLength(20);
});

test("plusieurs tours par passage : un fichier que Paperless n'arrive pas à lire n'est renvoyé qu'une fois par passage", async () => {
  await ajouter("d1");
  const { client, envoyes } = fauxClient({ etat: () => ({ etat: "echec", raison: "illisible" }) });
  await lancerEnTours(client, 6).passage;
  const [l] = await db.select().from(televersement);
  expect(envoyes).toHaveLength(1);
  expect(l).toMatchObject({ statut: "a_envoyer", essais: 1 });
});

test("plusieurs tours par passage : file vide, aucune pause", async () => {
  const { client } = fauxClient();
  const { passage, pauses } = lancerEnTours(client, 6);
  await passage;
  expect(pauses).toEqual([]);
});

test("tâche encore en file chez Paperless après plus d'une heure : on attend, aucun renvoi, aucun essai", async () => {
  const id = await ajouter("d1");
  const t0 = new Date("2026-11-28T10:00:00Z");
  const { client, envoyes } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  await lancer(client, () => t0); // envoi à t0
  await lancer(client, () => new Date(t0.getTime() + 61 * 60_000));
  await lancer(client, () => new Date(t0.getTime() + 23 * 60 * 60_000));
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "en_cours", essais: 0, tachePaperless: "tache-1", erreur: null });
  expect(envoyes).toHaveLength(1);
});

test("tâche connue de Paperless mais toujours pas finie après 24 h : retour à a_envoyer, essais + 1", async () => {
  const id = await ajouter("d1");
  const t0 = new Date("2026-11-28T10:00:00Z");
  const { client } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  await lancer(client, () => t0);
  await lancer(client, () => new Date(t0.getTime() + 25 * 60 * 60_000));
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "a_envoyer", essais: 1, tachePaperless: null });
  expect(t!.erreur).toBeTruthy();
});

test("tâche inconnue de Paperless : patience pendant une heure, puis retour à a_envoyer, essais + 1", async () => {
  const id = await ajouter("d1");
  const t0 = new Date("2026-11-28T10:00:00Z");
  const { client } = fauxClient({ etat: () => ({ etat: "inconnue" }) });
  await lancer(client, () => t0);
  await lancer(client, () => new Date(t0.getTime() + 59 * 60_000));
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "en_cours", essais: 0 });

  await lancer(client, () => new Date(t0.getTime() + 61 * 60_000));
  const [t] = await db.select().from(televersement).where(eq(televersement.id, id));
  expect(t).toMatchObject({ statut: "a_envoyer", essais: 1, tachePaperless: null });
  expect(t!.erreur).toBeTruthy();
});

test("une erreur de base sur un élément n'empêche pas les autres", async () => {
  await ajouter("d1");
  await ajouter("d2");
  const { client } = fauxClient({ etat: () => ({ etat: "reussi", documentId: 1 }) });
  await lancer(client); // les deux passent en_cours
  // Le document 1 est déjà pris par un titre trop... : on simule en supprimant d1 pendant l'interrogation.
  const vrai = client.etatTeleversement;
  client.etatTeleversement = async (u, s) => {
    if (u === "tache-1") await db.delete(televersement).where(eq(televersement.origineId, "d1"));
    return vrai(u, s);
  };
  await lancer(client);
  const restants = await db.select().from(televersement);
  expect(restants.map((t) => t.statut)).toEqual(["termine"]);
});

test("signal déjà déclenché : rien n'est envoyé", async () => {
  await ajouter("d1");
  const ctrl = new AbortController();
  ctrl.abort();
  const { client, envoyes } = fauxClient();
  await creerTacheEnvoiPaperless({ client: async () => client }).executer({ signal: ctrl.signal });
  expect(envoyes).toHaveLength(0);
});

test("panne de Paperless : le passage échoue avec un message fixe (jamais une réussite), rien n'est marqué", async () => {
  await ajouter("d1");
  const { client } = fauxClient({ erreurEnvoi: new ErreurPaperless("Paperless est injoignable.", true) });
  await expect(lancer(client)).rejects.toThrow(new Error("Paperless injoignable : envoi reporté"));
  const [t] = await db.select().from(televersement);
  expect(t).toMatchObject({ statut: "a_envoyer", essais: 0, tachePaperless: null });
  expect(await db.select().from(document)).toHaveLength(0);
});

test("panne interrompue par l'arrêt du worker : simple retour, sans erreur", async () => {
  await ajouter("d1");
  const ctrl = new AbortController();
  const { client } = fauxClient();
  client.televerser = async () => {
    ctrl.abort();
    throw new ErreurPaperless("Appel à Paperless interrompu.", true);
  };
  await expect(creerTacheEnvoiPaperless({ client: async () => client }).executer({ signal: ctrl.signal })).resolves.toBeUndefined();
  expect((await db.select().from(televersement))[0]).toMatchObject({ statut: "a_envoyer", essais: 0 });
});

test("erreur inattendue sur un élément : un essai compté pour lui, les suivants partent quand même ; echec au 10e", async () => {
  await ajouter("d1");
  await ajouter("d2");
  const erreurs = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { client, envoyes } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  const vrai = client.televerser;
  client.televerser = async (f, s) => {
    if (f.nom === "d1.pdf") throw new TypeError("boum");
    return vrai(f, s);
  };
  await lancer(client);
  const [d1] = await db.select().from(televersement).where(eq(televersement.origineId, "d1"));
  const [d2] = await db.select().from(televersement).where(eq(televersement.origineId, "d2"));
  expect(d1).toMatchObject({ statut: "a_envoyer", essais: 1 });
  expect(d1!.erreur).toBe("Erreur inattendue pendant l'envoi ; nouvel essai prévu.");
  expect(d2).toMatchObject({ statut: "en_cours" });
  expect(envoyes).toEqual(["d2.pdf"]);
  const journal = erreurs.mock.calls.map((c) => String(c[0])).join("\n");
  expect(journal).toContain(d1!.id);
  expect(journal).toContain("TypeError: boum");
  expect(journal).not.toContain("d1.pdf");

  for (let i = 0; i < 9; i++) await lancer(client);
  expect((await db.select().from(televersement).where(eq(televersement.origineId, "d1")))[0]).toMatchObject({ statut: "echec", essais: 10 });
  erreurs.mockRestore();
});

test("le contenu est lu juste avant chaque envoi, pas dans la liste du passage", async () => {
  await ajouter("d1", "depot", "premier");
  await ajouter("d2", "depot", "ancien");
  const recus: string[] = [];
  const { client } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  client.televerser = async (f) => {
    recus.push(f.contenu.toString());
    // Pendant l'envoi du premier, le contenu du second change : c'est le nouveau qui doit partir.
    if (f.nom === "d1.pdf") await db.update(televersement).set({ contenu: Buffer.from("nouveau") }).where(eq(televersement.origineId, "d2"));
    return `tache-${recus.length}`;
  };
  await lancer(client);
  expect(recus).toEqual(["premier", "nouveau"]);
});

test("une pièce jointe d'un mail « foyer » part avec la date du mail ; le document la reprend", async () => {
  const dateMail = new Date("2026-05-02T08:30:00Z");
  const [m] = await db.insert(mail).values({ gmMsgid: "g-date", uid: 2, filId: "f", dateMail }).returning();
  await db
    .insert(pieceJointe)
    .values({ mailId: m!.id, nom: "a.pdf", typeMime: "application/pdf", taille: 3, sha256: "y", contenu: Buffer.from("abc") });
  await appliquerDecision(m!.id, "foyer", "humain");
  const dates: (Date | undefined)[] = [];
  const { client } = fauxClient();
  const vrai = client.televerser;
  client.televerser = async (f, s) => {
    dates.push(f.creeLe);
    return vrai(f, s);
  };
  await lancer(client);
  await lancer(client);
  expect(dates).toEqual([dateMail]);
  expect((await db.select().from(document))[0]!.dateDocument).toEqual(dateMail);
});

test("un dépôt sans date n'envoie pas de date à Paperless", async () => {
  await ajouter("d1");
  const dates: (Date | undefined)[] = [];
  const { client } = fauxClient({ etat: () => ({ etat: "en_cours" }) });
  client.televerser = async (f) => {
    dates.push(f.creeLe);
    return "tache-1";
  };
  await lancer(client);
  expect(dates).toEqual([undefined]);
});
