// Tests d'intégration du tri des mails : téléversements des pièces des mails « foyer », conservation pour les
// « écarté », IA en panne, idempotence et repêchage (foyer → écarté → foyer).
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { mail, pieceJointe, regleTri, televersement } from "@/lib/db/schema";
import { clientIaFactice } from "@/lib/ia/factices";
import { ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";
import { appliquerDecision } from "@/lib/mails/tri";
import { creerTacheTriMails } from "@/worker/taches/tri-mails";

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

test("IA en panne : les mails restent a_classer", async () => {
  const id = await creerMail({ texte: "[panne]", pieces: 1 });
  await lancer();
  expect((await statutDe(id)).statut).toBe("a_classer");
  expect(await db.select().from(televersement)).toHaveLength(0);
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
