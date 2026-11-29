// Tests d'intégration du stockage des mails relevés : idempotence, doublon sous un autre UID, erreurs, atomicité du lot.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { curseurImap, mail, pieceJointe } from "@/lib/db/schema";
import type { MailAnalyse } from "@/lib/mails/analyse";
import { enregistrerLot, enregistrerLotTolerant, type MailRecu } from "@/lib/mails/stockage";

const BOITE = "[Gmail]/Tous les messages";
const curseur = (uidBas: number, uidHaut = 100) => ({ uidValidity: 7, uidHaut, uidBas, totalBoite: 42 });

function piece(nom: string, contenu: Buffer, enLigne = false) {
  return {
    nom,
    type: "application/pdf",
    taille: contenu.length,
    sha256: createHash("sha256").update(contenu).digest("hex"),
    contenu,
    enLigne,
  };
}

function analyse(pieces: MailAnalyse["pieces"] = []): MailAnalyse {
  return {
    expediteur: "a@exemple.test",
    destinataires: ["b@exemple.test"],
    objet: "Objet",
    date: new Date("2026-11-02T09:00:00Z"),
    texte: "Texte",
    pieces,
    entetes: { listUnsubscribe: false, precedence: null },
  };
}

const recu = (gmMsgid: string, uid: number, a: MailRecu["analyse"], libelles = ["\\Inbox"]): MailRecu => ({
  gmMsgid,
  uid,
  filId: "fil1",
  libelles,
  analyse: a,
});

beforeEach(async () => {
  await db.delete(pieceJointe);
  await db.delete(mail);
  await db.delete(curseurImap);
});

test("enregistrer deux fois le même lot : 1 mail et 1 pièce jointe", async () => {
  const lot = [recu("g1", 10, analyse([piece("a.pdf", Buffer.from("contenu"))]))];
  await enregistrerLot(BOITE, curseur(10), lot);
  await enregistrerLot(BOITE, curseur(10), lot);
  expect(await db.select().from(mail)).toHaveLength(1);
  const pj = await db.select().from(pieceJointe);
  expect(pj).toHaveLength(1);
  expect(pj[0]).toMatchObject({ statut: "en_attente_tri", nom: "a.pdf" });
  expect(pj[0]!.contenu?.toString()).toBe("contenu");
});

test("même gm_msgid sous un autre UID et un autre libellé : toujours 1 mail", async () => {
  await enregistrerLot(BOITE, curseur(10), [recu("g1", 10, analyse(), ["\\Inbox"])]);
  await enregistrerLot(BOITE, curseur(5), [recu("g1", 55, analyse(), ["Factures"])]);
  const m = await db.select().from(mail);
  expect(m).toHaveLength(1);
  expect(m[0]!.uid).toBe(10);
  expect(m[0]!.statut).toBe("a_classer");
});

test("mail en erreur : statut erreur avec message", async () => {
  await enregistrerLot(BOITE, curseur(10), [recu("g2", 11, { erreur: "Source illisible" })]);
  const [m] = await db.select().from(mail).where(eq(mail.gmMsgid, "g2"));
  expect(m).toMatchObject({ statut: "erreur", erreur: "Source illisible", texte: "" });
});

test("pièce en ligne < 20 Ko : ignorée et contenu non conservé ; en ligne plus grosse : conservée", async () => {
  const grosse = Buffer.alloc(25_000, 1);
  await enregistrerLot(BOITE, curseur(10), [
    recu("g3", 12, analyse([piece("logo.png", Buffer.from("petit"), true), piece("photo.png", grosse, true)])),
  ]);
  const pj = await db.select().from(pieceJointe);
  const logo = pj.find((p) => p.nom === "logo.png")!;
  const photo = pj.find((p) => p.nom === "photo.png")!;
  expect(logo).toMatchObject({ statut: "ignoree", contenu: null });
  expect(photo.statut).toBe("en_attente_tri");
  expect(photo.contenu).not.toBeNull();
});

test("pièce non prise en charge (invitation, vidéo) : statut non_pris_en_charge, contenu non conservé", async () => {
  const invitation = { ...piece("invitation.ics", Buffer.from("BEGIN:VCALENDAR")), type: "text/calendar" };
  const video = { ...piece("film.mp4", Buffer.from("video")), type: "video/mp4" };
  await enregistrerLot(BOITE, curseur(10), [recu("g5", 13, analyse([invitation, video, piece("a.pdf", Buffer.from("pdf"))]))]);
  const pj = await db.select().from(pieceJointe);
  expect(pj.find((p) => p.nom === "invitation.ics")).toMatchObject({ statut: "non_pris_en_charge", contenu: null });
  expect(pj.find((p) => p.nom === "film.mp4")).toMatchObject({ statut: "non_pris_en_charge", contenu: null });
  expect(pj.find((p) => p.nom === "a.pdf")).toMatchObject({ statut: "en_attente_tri" });
});

test("le curseur est enregistré avec le lot", async () => {
  await enregistrerLot(BOITE, curseur(10), [recu("g4", 10, analyse())]);
  const [c] = await db.select().from(curseurImap);
  expect(c).toMatchObject({ boite: BOITE, uidValidity: 7, uidHaut: 100, uidBas: 10, totalBoite: 42 });
});

test("une erreur au milieu du lot : rien d'écrit, curseur inchangé", async () => {
  await enregistrerLot(BOITE, curseur(50), [recu("g5", 50, analyse())]);
  const mauvais = recu("g6", 49, analyse());
  // Un NUL dans un texte fait échouer l'insertion PostgreSQL au milieu de la transaction.
  mauvais.analyse = { ...analyse(), objet: "avant\u0000après" };
  await expect(
    enregistrerLot(BOITE, curseur(1), [recu("g7", 48, analyse()), mauvais]),
  ).rejects.toThrow();
  const m = await db.select().from(mail);
  expect(m.map((x) => x.gmMsgid)).toEqual(["g5"]);
  const [c] = await db.select().from(curseurImap);
  expect(c!.uidBas).toBe(50);
});

test("lot tolérant : le mail refusé par la base devient une ligne erreur, les autres sont stockés, le curseur avance", async () => {
  await enregistrerLot(BOITE, curseur(50), [recu("g5", 50, analyse())]);
  const mauvais = recu("g6", 49, { ...analyse([piece("x.pdf", Buffer.from("x"))]), expediteur: "a\u0000@exemple.test" });
  await enregistrerLotTolerant(BOITE, curseur(1), [recu("g7", 48, analyse()), mauvais, recu("g8", 47, analyse())]);
  const m = await db.select().from(mail);
  expect(m.map((x) => x.gmMsgid).sort()).toEqual(["g5", "g6", "g7", "g8"]);
  const g6 = m.find((x) => x.gmMsgid === "g6")!;
  expect(g6.statut).toBe("erreur");
  expect(g6.erreur).not.toContain("exemple");
  expect(await db.select().from(pieceJointe)).toHaveLength(0);
  const [c] = await db.select().from(curseurImap);
  expect(c!.uidBas).toBe(1);
});
