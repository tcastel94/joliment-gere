// Tests d'intégration du tri des mails : téléversements des pièces des mails « foyer », conservation pour les
// « écarté », IA en panne, idempotence et repêchage (foyer → écarté → foyer).
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { mail, pieceJointe, regleTri, televersement } from "@/lib/db/schema";
import { clientIaFactice } from "@/lib/ia/factices";
import { ErreurIaIndisponible, ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";
import { appliquerDecision } from "@/lib/mails/tri";
import { creerTacheTriMails, MESSAGE_IA_INJOIGNABLE } from "@/worker/taches/tri-mails";

let n = 0;
async function creerMail(o: { expediteur?: string; texte?: string; pieces?: number } = {}) {
  n++;
  const [m] = await db
    .insert(mail)
    .values({ gmMsgid: `gm${n}`, uid: n, filId: "f", expediteur: o.expediteur ?? "Banque <contact@banque.exemple.test>", objet: "Relevé", texte: o.texte ?? "Votre relevé" })
    .returning();
  for (let i = 0; i < (o.pieces ?? 0); i++) {
    await db.insert(pieceJointe).values({ mailId: m!.id, nom: `p${i}.pdf`, typeMime: "application/pdf", taille: 3, sha256: `s${n}-${i}`, contenu: Buffer.from("abc") });
  }
  return m!.id;
}
const lancer = (ia?: ClientIa) => creerTacheTriMails({ ia: () => ia ?? clientIaFactice }).executer({ signal: new AbortController().signal });
const statutDe = async (id: string) => (await db.select().from(mail).where(eq(mail.id, id)))[0]!;
const piecesDe = (id: string) => db.select().from(pieceJointe).where(eq(pieceJointe.mailId, id));

beforeEach(async () => {
  await db.delete(televersement);
  await db.delete(pieceJointe);
  await db.delete(mail);
  await db.delete(regleTri);
});

test("mail foyer avec pièce jointe : 1 téléversement, pièce a_envoyer sans contenu", async () => {
  const id = await creerMail({ pieces: 1 });
  await lancer();
  expect(await statutDe(id)).toMatchObject({ statut: "foyer", statutPar: "ia" });
  const tel = await db.select().from(televersement);
  expect(tel).toHaveLength(1);
  const [p] = await piecesDe(id);
  expect(p).toMatchObject({ statut: "a_envoyer", televersementId: tel[0]!.id, contenu: null });
  expect(tel[0]).toMatchObject({ origine: "piece_jointe", origineId: p!.id });
  expect(tel[0]!.contenu?.toString()).toBe("abc");
});

test("mail écarté (règle) : aucun téléversement, contenu conservé", async () => {
  await db.insert(regleTri).values({ type: "domaine", valeur: "banque.exemple.test", decision: "ecarte" });
  const id = await creerMail({ pieces: 1 });
  await lancer();
  expect(await statutDe(id)).toMatchObject({ statut: "ecarte", statutPar: "regle" });
  expect(await db.select().from(televersement)).toHaveLength(0);
  const [p] = await piecesDe(id);
  expect(p).toMatchObject({ statut: "en_attente_tri" });
  expect(p!.contenu?.toString()).toBe("abc");
});

test("IA en panne : mails IA restent a_classer, aucun essai compté, l'exécution échoue avec le message fixe", async () => {
  const id = await creerMail({ texte: "[panne]", pieces: 1 });
  await expect(lancer()).rejects.toThrow(MESSAGE_IA_INJOIGNABLE);
  expect(await statutDe(id)).toMatchObject({ statut: "a_classer", essaisTri: 0 });
  expect(await db.select().from(televersement)).toHaveLength(0);
});

test("panne franche d'Ollama (connexion refusée, 5xx, modèle absent) pendant de nombreux passages : aucun mail ne part dans « À vérifier »", async () => {
  const injoignable: ClientIa = {
    ...clientIaFactice,
    async discuterJson() {
      throw new ErreurIaIndisponible(); // delai = false : connexion refusée, 5xx ou configuration
    },
  };
  const ids = [await creerMail(), await creerMail(), await creerMail()];
  for (let i = 0; i < 15; i++) await expect(lancer(injoignable)).rejects.toThrow(MESSAGE_IA_INJOIGNABLE);
  for (const id of ids) expect(await statutDe(id)).toMatchObject({ statut: "a_classer", essaisTri: 0 });
  await lancer(); // Ollama revenu : tout est trié
  for (const id of ids) expect((await statutDe(id)).statut).toBe("foyer");
});

test("IA qui expire toujours : les mails décidables par règle derrière sont tranchés, le mail fautif finit a_verifier au 3e essai", async () => {
  await db.insert(regleTri).values({ type: "domaine", valeur: "pub.exemple.test", decision: "ecarte" });
  const fautif = await creerMail({ texte: "[expire]" });
  const autreIa = await creerMail({ texte: "tout va bien" });
  const parRegle = await creerMail({ expediteur: "x@pub.exemple.test" });
  await expect(lancer()).rejects.toThrow(MESSAGE_IA_INJOIGNABLE);
  expect(await statutDe(parRegle)).toMatchObject({ statut: "ecarte", statutPar: "regle" });
  expect((await statutDe(autreIa)).statut).toBe("a_classer");
  await expect(lancer()).rejects.toThrow(MESSAGE_IA_INJOIGNABLE);
  await expect(lancer()).rejects.toThrow(MESSAGE_IA_INJOIGNABLE);
  expect(await statutDe(fautif)).toMatchObject({ statut: "a_verifier", statutPar: null, essaisTri: 3 });
  await lancer(); // le fautif ne bloque plus : l'IA traite le suivant
  expect(await statutDe(autreIa)).toMatchObject({ statut: "foyer", statutPar: "ia" });
});

test("mail empoisonné en tête de file : les suivants sont tranchés, lui finit a_verifier au 3e passage", async () => {
  const ia: ClientIa = {
    ...clientIaFactice,
    async discuterJson(p) {
      if (p.utilisateur.includes("[poison]")) throw new Error("boum");
      return clientIaFactice.discuterJson(p);
    },
  };
  const poison = await creerMail({ texte: "[poison]" });
  const suivant = await creerMail();
  await lancer(ia);
  expect(await statutDe(suivant)).toMatchObject({ statut: "foyer" });
  expect(await statutDe(poison)).toMatchObject({ statut: "a_classer", essaisTri: 1 });
  await lancer(ia);
  await lancer(ia);
  expect(await statutDe(poison)).toMatchObject({ statut: "a_verifier", statutPar: null, essaisTri: 3 });
});

test("signal déclenché : aucun mail n'est traité", async () => {
  const id = await creerMail();
  const c = new AbortController();
  c.abort();
  await creerTacheTriMails({ ia: () => clientIaFactice }).executer({ signal: c.signal });
  expect((await statutDe(id)).statut).toBe("a_classer");
});

test("réponse IA invalide : à vérifier, pièces intactes", async () => {
  const ia: ClientIa = { ...clientIaFactice, async discuterJson() { throw new ErreurIaReponseInvalide(); } };
  const id = await creerMail({ pieces: 1 });
  await lancer(ia);
  expect(await statutDe(id)).toMatchObject({ statut: "a_verifier", statutPar: "ia" });
  expect((await piecesDe(id))[0]!.statut).toBe("en_attente_tri");
});

test("un mail déjà tranché par un humain n'est pas écrasé par la tâche", async () => {
  const id = await creerMail();
  await db.update(mail).set({ statut: "ecarte", statutPar: "humain" }).where(eq(mail.id, id));
  await lancer();
  expect(await statutDe(id)).toMatchObject({ statut: "ecarte", statutPar: "humain" });
});

test("appliquerDecision : idempotent, et repêchage foyer → écarté → foyer sans doublon", async () => {
  const id = await creerMail({ pieces: 2 });
  await appliquerDecision(id, "ecarte", "ia");
  await appliquerDecision(id, "foyer", "humain");
  await appliquerDecision(id, "foyer", "humain");
  await appliquerDecision(id, "ecarte", "humain");
  await appliquerDecision(id, "foyer", "humain");
  expect(await db.select().from(televersement)).toHaveLength(2);
  expect((await piecesDe(id)).every((p) => p.statut === "a_envoyer" && p.contenu === null)).toBe(true);
  expect(await statutDe(id)).toMatchObject({ statut: "foyer", statutPar: "humain" });
});

test("mail foyer : une pièce non prise en charge restée en attente n'est jamais envoyée à Paperless", async () => {
  const id = await creerMail({ pieces: 1 });
  await db.insert(pieceJointe).values({ mailId: id, nom: "invitation.ics", typeMime: "text/calendar", taille: 3, sha256: "ics", contenu: Buffer.from("ics") });
  await appliquerDecision(id, "foyer", "humain");
  const pieces = await piecesDe(id);
  expect(pieces.find((p) => p.nom === "invitation.ics")).toMatchObject({ statut: "non_pris_en_charge", contenu: null, televersementId: null });
  expect(pieces.find((p) => p.nom === "p0.pdf")).toMatchObject({ statut: "a_envoyer" });
  const tel = await db.select().from(televersement);
  expect(tel.map((t) => t.nom)).toEqual(["p0.pdf"]);
});
