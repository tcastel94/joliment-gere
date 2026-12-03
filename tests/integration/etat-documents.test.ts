// Tests d'intégration des compteurs « zéro perte » et des décisions humaines sur les mails (À vérifier / Écartés).
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { curseurImap, document, fichierDrive, journalAudit, mail, pieceJointe, regleTri, televersement } from "@/lib/db/schema";
import { compterEtat, deciderMail, listerErreurs, listerMails, resumeDocuments } from "@/lib/documents/etat";

let n = 0;
async function creerMail(o: { statut?: "a_classer" | "foyer" | "ecarte" | "a_verifier" | "erreur"; expediteur?: string; indexe?: boolean; erreurIndex?: string; erreur?: string; pieces?: number } = {}) {
  n++;
  const [m] = await db
    .insert(mail)
    .values({
      gmMsgid: `gm${n}`, uid: n, filId: "f", expediteur: o.expediteur ?? `Pub <pub${n}@exemple.test>`, objet: "Objet", texte: "t",
      statut: o.statut ?? "a_classer", erreur: o.erreur ?? null, erreurIndex: o.erreurIndex ?? null,
      indexeAt: o.indexe ? new Date() : null,
    })
    .returning();
  for (let i = 0; i < (o.pieces ?? 0); i++) {
    await db.insert(pieceJointe).values({ mailId: m!.id, nom: `p${i}.pdf`, typeMime: "application/pdf", taille: 3, sha256: `s${n}-${i}`, contenu: Buffer.from("abc") });
  }
  return m!.id;
}
const statutDe = async (id: string) => (await db.select().from(mail).where(eq(mail.id, id)))[0]!;

beforeEach(async () => {
  await db.delete(journalAudit).catch(() => {});
  await db.delete(fichierDrive);
  await db.delete(televersement);
  await db.delete(pieceJointe);
  await db.delete(mail);
  await db.delete(regleTri);
  await db.delete(curseurImap);
  await db.delete(document);
});

test("compteurs exacts et invariant recus = aClasser + foyer + ecartes + aVerifier + erreurs", async () => {
  await db.insert(curseurImap).values({ boite: "b", uidValidity: 1, uidHaut: 1, uidBas: 1, totalBoite: 10 });
  await creerMail({ statut: "a_classer" });
  await creerMail({ statut: "foyer", indexe: true });
  await creerMail({ statut: "foyer" });
  await creerMail({ statut: "foyer", erreurIndex: "Lecture impossible." });
  await creerMail({ statut: "ecarte" });
  await creerMail({ statut: "ecarte" });
  await creerMail({ statut: "a_verifier" });
  await creerMail({ statut: "erreur", erreur: "Mail illisible." });
  const e = await compterEtat();
  expect(e.mails).toMatchObject({ boite: 10, recus: 8, aClasser: 1, foyer: 3, indexes: 1, ecartes: 2, aVerifier: 1, erreurs: 1 });
  expect(e.mails.recus).toBe(e.mails.aClasser + e.mails.foyer + e.mails.ecartes + e.mails.aVerifier + e.mails.erreurs);
  expect(e.mails.erreursIndex).toBe(1);
});

test("boite est null avant la première relève ; compteurs drive et téléversements", async () => {
  const [d] = await db.insert(document).values({ paperlessId: 1, titre: "d", typeMime: "application/pdf", origine: "drive", indexeAt: new Date() }).returning();
  const v = { typeMime: "application/pdf", version: "1", modifieAt: new Date(), vuAt: new Date() };
  await db.insert(fichierDrive).values([
    { driveId: "a", nom: "a.pdf", chemin: "a.pdf", statut: "envoye", documentId: d!.id, ...v },
    { driveId: "b", nom: "b.pdf", chemin: "b.pdf", statut: "envoye", ...v },
    { driveId: "c", nom: "c.xyz", chemin: "c.xyz", statut: "non_pris_en_charge", ...v },
    { driveId: "d", nom: "d.pdf", chemin: "d.pdf", statut: "erreur", erreur: "Téléchargement impossible.", ...v },
    { driveId: "e", nom: "e.pdf", chemin: "e.pdf", statut: "a_envoyer", ...v },
  ]);
  await db.insert(televersement).values([
    { origine: "depot", origineId: "1", nom: "x", typeMime: "application/pdf", statut: "a_envoyer" },
    { origine: "depot", origineId: "2", nom: "x", typeMime: "application/pdf", statut: "en_cours" },
    { origine: "depot", origineId: "3", nom: "x", typeMime: "application/pdf", statut: "echec", erreur: "e" },
  ]);
  const e = await compterEtat();
  expect(e.mails.boite).toBeNull();
  expect(e.drive).toEqual({ vus: 5, envoyes: 2, indexes: 1, nonPrisEnCharge: 1, erreurs: 1 });
  expect(e.televersements).toEqual({ enAttente: 2, echecs: 1 });
});

test("garder un mail à vérifier : foyer par humain, pièces mises en file, journal sans adresse", async () => {
  const id = await creerMail({ statut: "a_verifier", pieces: 1 });
  await deciderMail(id, "foyer", false, null);
  expect(await statutDe(id)).toMatchObject({ statut: "foyer", statutPar: "humain" });
  expect(await db.select().from(televersement)).toHaveLength(1);
  expect(await db.select().from(regleTri)).toHaveLength(0);
  const [j] = await db.select().from(journalAudit).where(eq(journalAudit.action, "mail.tri_manuel"));
  expect(j!.details).toEqual({ mailId: id, decision: "foyer", regle: false });
});

test("toujours pour cet expéditeur : règle créée, appliquée aux autres mails en attente, jamais aux mails déjà tranchés par un humain", async () => {
  const exp = "Banque <Contact@Banque.exemple.test>";
  const a = await creerMail({ statut: "a_verifier", expediteur: exp });
  const b = await creerMail({ statut: "a_classer", expediteur: "Autre nom <contact@banque.exemple.test>" });
  const c = await creerMail({ statut: "a_verifier", expediteur: "Voisin <contact@banque.exemple.test.autre>" });
  const h = await creerMail({ statut: "ecarte", expediteur: exp });
  await db.update(mail).set({ statutPar: "humain" }).where(eq(mail.id, h));
  await deciderMail(a, "foyer", true, null);
  const [r] = await db.select().from(regleTri);
  expect(r).toMatchObject({ type: "expediteur", valeur: "contact@banque.exemple.test", decision: "foyer" });
  expect(await statutDe(b)).toMatchObject({ statut: "foyer", statutPar: "regle" });
  expect((await statutDe(c)).statut).toBe("a_verifier");
  expect((await statutDe(h)).statut).toBe("ecarte");
  // Changer d'avis met la règle à jour (upsert), sans doublon.
  await deciderMail(a, "ecarte", true, null);
  const regles = await db.select().from(regleTri);
  expect(regles).toHaveLength(1);
  expect(regles[0]!.decision).toBe("ecarte");
});

test("listerMails : pagination, plus récent d'abord, total", async () => {
  for (let i = 0; i < 3; i++) await creerMail({ statut: "ecarte" });
  const p1 = await listerMails("ecarte", 1, 2);
  expect(p1.lignes).toHaveLength(2);
  expect(p1.total).toBe(3);
  expect((await listerMails("ecarte", 2, 2)).lignes).toHaveLength(1);
});


test("pièces jointes non prises en charge comptées et listées ; téléversements en échec listés avec le lien vers le mail", async () => {
  const id = await creerMail({ statut: "foyer" });
  const [ics] = await db
    .insert(pieceJointe)
    .values({ mailId: id, nom: "invitation.ics", typeMime: "text/calendar", taille: 3, sha256: "ics", statut: "non_pris_en_charge" })
    .returning();
  const [pj] = await db
    .insert(pieceJointe)
    .values({ mailId: id, nom: "scan.pdf", typeMime: "application/pdf", taille: 3, sha256: "scan", statut: "a_envoyer" })
    .returning();
  await db.insert(televersement).values([
    { origine: "piece_jointe", origineId: pj!.id, nom: "scan.pdf", typeMime: "application/pdf", statut: "echec", erreur: "Paperless a refusé le fichier." },
    { origine: "depot", origineId: "d1", nom: "photo.jpg", typeMime: "image/jpeg", statut: "echec", erreur: null },
    { origine: "depot", origineId: "d2", nom: "ok.pdf", typeMime: "application/pdf", statut: "termine" },
  ]);
  const e = await compterEtat();
  expect(e.piecesJointes).toEqual({ nonPrisesEnCharge: 1 });
  expect(e.televersements.echecs).toBe(2);
  const l = await listerErreurs();
  expect(l.piecesNonPrises).toEqual([
    { id: ics!.id, nom: "invitation.ics", mailId: id, raison: "Format non pris en charge (invitation, carte de visite ou signature)." },
  ]);
  expect(l.televersementsEchec).toEqual(
    expect.arrayContaining([
      { id: expect.any(String), nom: "scan.pdf", origine: "piece_jointe", message: "Paperless a refusé le fichier.", mailId: id },
      { id: expect.any(String), nom: "photo.jpg", origine: "depot", message: "Paperless n'a pas pu ajouter ce fichier.", mailId: null },
    ]),
  );
  expect(l.televersementsEchec).toHaveLength(2);
});

test("resumeDocuments : documents archivés (versions actuelles), dépôts, dernier dépôt et état de la relève", async () => {
  expect(await resumeDocuments()).toEqual({ archives: 0, deposes: 0, dernierDepot: null, releveTerminee: null });
  const ancien = new Date("2026-10-01T10:00:00Z");
  const recent = new Date("2026-11-20T10:00:00Z");
  const [nouvelle] = await db.insert(document).values({ paperlessId: 1, titre: "v2", typeMime: "application/pdf", origine: "depot", creeAt: recent }).returning();
  await db.insert(document).values([
    { paperlessId: 2, titre: "v1", typeMime: "application/pdf", origine: "depot", creeAt: ancien, remplacePar: nouvelle!.id },
    { paperlessId: 3, titre: "pj", typeMime: "application/pdf", origine: "piece_jointe" },
    { paperlessId: 4, titre: "drive", typeMime: "image/png", origine: "drive" },
  ]);
  await db.insert(curseurImap).values({ boite: "b", uidValidity: 1, uidHaut: 50, uidBas: 20, totalBoite: 100 });
  expect(await resumeDocuments()).toEqual({ archives: 3, deposes: 1, dernierDepot: recent, releveTerminee: false });
  await db.update(curseurImap).set({ uidBas: 1 });
  expect((await resumeDocuments()).releveTerminee).toBe(true);
});
