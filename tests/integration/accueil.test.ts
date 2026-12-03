// Tests d'intégration des données de l'accueil : états d'installation, connexions, phrase d'état, récents, questions.
import { beforeEach, expect, test, vi } from "vitest";
import { db } from "@/lib/db";
import { curseurImap, document, executionTache, fichierDrive, mail, question, secret, televersement, utilisateur } from "@/lib/db/schema";
import { donneesAccueil, dureeRelative } from "@/lib/accueil/donnees";
import { resumeDocuments } from "@/lib/documents/etat";
import { enregistrerSecret } from "@/lib/secrets";

const MAINTENANT = new Date("2026-11-29T12:00:00Z");
const il = (minutes: number) => new Date(MAINTENANT.getTime() - minutes * 60_000);
let n = 0;
let jeff = "";
let morgane = "";

async function creerMail(o: { statut?: "foyer" | "a_verifier" | "ecarte" | "a_classer"; objet?: string; creeAt?: Date } = {}) {
  n++;
  await db.insert(mail).values({
    gmMsgid: `gm${n}`, uid: n, filId: "f", expediteur: `Pub <p${n}@exemple.test>`, objet: o.objet ?? "Objet", texte: "t",
    statut: o.statut ?? "foyer", creeAt: o.creeAt ?? il(n),
  });
}
async function creerDoc(origine: "piece_jointe" | "drive" | "depot", creeAt: Date, titre = "Doc") {
  n++;
  await db.insert(document).values({ paperlessId: n, titre, typeMime: "application/pdf", origine, creeAt });
}

beforeEach(async () => {
  vi.unstubAllEnvs();
  await db.delete(question);
  await db.delete(fichierDrive);
  await db.delete(televersement);
  await db.delete(document);
  await db.delete(mail);
  await db.delete(curseurImap);
  await db.delete(executionTache);
  await db.delete(secret);
  await db.delete(utilisateur);
  const [a, b] = await db
    .insert(utilisateur)
    .values([
      { email: "jeff@exemple.test", nomAffiche: "Jeff", hashMdp: "x" },
      { email: "morgane@exemple.test", nomAffiche: "Morgane", hashMdp: "x" },
    ])
    .returning();
  jeff = a!.id;
  morgane = b!.id;
});

test("base vide : pas branchée, 5 connexions inactives, rien à lister", async () => {
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.nom).toBe("Jeff");
  expect(d.dateDuJour).toBe("dimanche 29 novembre");
  expect(d.installation).toEqual({ etat: "pas_branchee", documents: 0, boiteBranchee: false });
  expect(d.aVerifier).toBe(0);
  expect(d.connexions.map((c) => c.nom)).toEqual(["Gmail", "Google Drive", "Archive", "Assistant local", "Claude (secours)"]);
  expect(d.connexions.map((c) => c.etat)).toEqual(["inactif", "inactif", "inactif", "ok", "inactif"]);
  expect(d.recents).toEqual([]);
  expect(d.questions).toEqual([]);
  expect(d.phrase).toBe("Tout est à jour. Joliment géré.");
});

test("curseur à uid_bas 500 : en cours avec la part exacte ; uid_bas 1 : terminée", async () => {
  await db.insert(curseurImap).values({ boite: "b", uidValidity: 1, uidHaut: 1000, uidBas: 500, totalBoite: 1000 });
  for (let i = 0; i < 4; i++) await creerMail({ statut: i === 0 ? "ecarte" : "foyer" });
  let d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.installation).toEqual({ etat: "en_cours", releves: 4, total: 1000, part: 0.004 });
  expect(d.phrase).toBe("Vos documents s'installent tranquillement. Rien d'urgent aujourd'hui.");
  await creerDoc("depot", il(1));
  await db.update(curseurImap).set({ uidBas: 1 });
  d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.installation).toEqual({ etat: "terminee", gardes: 3, documents: 1, consultables: 0 });
  expect(d.phrase).toBe("Tout est à jour. Joliment géré.");
});

test("3 mails à vérifier : phrase dédiée", async () => {
  for (let i = 0; i < 3; i++) await creerMail({ statut: "a_verifier" });
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.aVerifier).toBe(3);
  expect(d.phrase).toBe("3 mails attendent votre avis.");
});

test("relève en erreur plus récente que la réussite : Gmail attention, phrase de panne prioritaire", async () => {
  vi.stubEnv("JG_IMAP_UTILISATEUR", "boite@exemple.test");
  vi.resetModules();
  const { donneesAccueil: don } = await import("@/lib/accueil/donnees");
  const { enregistrerSecret: enreg } = await import("@/lib/secrets");
  await enreg("imap.mot_de_passe_application", "abcd efgh");
  await db.insert(executionTache).values({
    nom: "releve-mails", intervalleMinutes: 5, derniereReussiteAt: il(120), derniereErreur: "Connexion refusée.", derniereErreurAt: il(10),
  });
  await creerMail({ statut: "a_verifier" });
  const d = await don(jeff, MAINTENANT);
  expect(d.connexions[0]).toEqual({ nom: "Gmail", etat: "attention", texte: "Ne répond pas depuis 2 h" });
  expect(d.phrase).toBe("Gmail ne répond pas depuis 2 h.");
});

test("secret illisible : non branché, sans lever ; Claude configuré : prêt", async () => {
  await db.insert(secret).values({ nom: "paperless.jeton", valeurChiffree: "illisible" });
  await enregistrerSecret("anthropic.cle_api", "cle-bidon");
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.connexions[2]).toEqual({ nom: "Archive", etat: "inactif", texte: "Non branché" });
  expect(d.connexions[4]).toEqual({ nom: "Claude (secours)", etat: "ok", texte: "Prêt, sur votre accord" });
});

test("Ollama injoignable plus récent que la réussite : Assistant local en attention ; autre erreur : non", async () => {
  await db.insert(executionTache).values([
    { nom: "tri-mails", intervalleMinutes: 5, derniereReussiteAt: il(30), derniereErreur: "Ollama injoignable : tri reporté", derniereErreurAt: il(5) },
    { nom: "indexation", intervalleMinutes: 5, derniereReussiteAt: il(30), derniereErreur: "Autre souci", derniereErreurAt: il(5) },
  ]);
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.connexions[3]).toEqual({ nom: "Assistant local", etat: "attention", texte: "Ne répond pas depuis 30 min" });
  await db.update(executionTache).set({ derniereReussiteAt: il(1) });
  expect((await donneesAccueil(jeff, MAINTENANT)).connexions[3]!.etat).toBe("ok");
});

test("récents : pas de pièce jointe, tri par arrivée, objet long conservé, limite 5", async () => {
  const long = "x".repeat(200);
  await creerMail({ objet: long, creeAt: il(10) });
  await creerMail({ objet: "", creeAt: il(50) });
  await creerMail({ statut: "ecarte", creeAt: il(1) });
  await creerDoc("piece_jointe", il(2), "PJ");
  await creerDoc("drive", il(20), "Drive doc");
  await creerDoc("depot", il(5), "Dépôt doc");
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.recents.map((r) => [r.origine, r.titre])).toEqual([
    ["Dépôt", "Dépôt doc"], ["Mail", long], ["Drive", "Drive doc"], ["Mail", "(sans objet)"],
  ]);
  expect(d.recents[1]!.type).toBe("mail");
});

test("questions : 3 dernières du foyer, réponse tronquée à 140, null si non répondue", async () => {
  await db.insert(question).values([
    { utilisateurId: jeff, texte: "Q1", etat: "repondue", reponse: "é".repeat(200), creeAt: il(5) },
    { utilisateurId: morgane, texte: "Q2", etat: "rien_trouve", reponse: "Rien trouvé", creeAt: il(4) },
    { utilisateurId: morgane, texte: "Q3", etat: "repondue", reponse: "Court", creeAt: il(3) },
    { utilisateurId: jeff, texte: "Q0", etat: "repondue", reponse: "vieux", creeAt: il(60) },
  ]);
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.questions.map((q) => [q.texte, q.qui, q.reponse])).toEqual([
    ["Q3", "Morgane", "Court"], ["Q2", "Morgane", null], ["Q1", "Jeff", `${"é".repeat(140)}…`],
  ]);
  // L'état est transmis tel quel : la carte en tire une courte phrase quand il n'y a pas de réponse.
  expect(d.questions.map((q) => q.etat)).toEqual(["repondue", "rien_trouve", "repondue"]);
});

test("dureeRelative", () => {
  const f = (minutes: number) => dureeRelative(il(minutes), MAINTENANT);
  expect(f(0)).toBe("à l'instant");
  expect(f(12)).toBe("il y a 12 min");
  expect(f(120)).toBe("il y a 2 h");
  expect(f(30 * 60)).toBe("hier");
  expect(f(3 * 24 * 60)).toBe("il y a 3 jours");
});

test("deux boîtes dont une terminée et une en cours : reste en cours", async () => {
  await db.insert(curseurImap).values([
    { boite: "a", uidValidity: 1, uidHaut: 10, uidBas: 1, totalBoite: 10 },
    { boite: "b", uidValidity: 1, uidHaut: 100, uidBas: 50, totalBoite: 100 },
  ]);
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.installation.etat).toBe("en_cours");
});

test("Gmail branché sans curseur : en attente de la première relève", async () => {
  vi.stubEnv("JG_IMAP_UTILISATEUR", "boite@exemple.test");
  vi.resetModules();
  const { donneesAccueil: don } = await import("@/lib/accueil/donnees");
  const { enregistrerSecret: enreg } = await import("@/lib/secrets");
  await enreg("imap.mot_de_passe_application", "abcd efgh");
  const d = await don(jeff, MAINTENANT);
  expect(d.connexions[0]).toEqual({ nom: "Gmail", etat: "ok", texte: "En attente de la première relève" });
  // La carte d'installation ne dit plus « pas encore branchée » : la boîte est configurée, la première relève arrive.
  expect(d.installation).toEqual({ etat: "pas_branchee", documents: 0, boiteBranchee: true });
});

test("un seul mail à vérifier : phrase au singulier", async () => {
  await creerMail({ statut: "a_verifier" });
  expect((await donneesAccueil(jeff, MAINTENANT)).phrase).toBe("1 mail attend votre avis.");
});

test("Drive en panne : connexion et phrase", async () => {
  await enregistrerSecret("drive.compte_service", JSON.stringify({ client_email: "a@exemple.test", private_key: "k" }));
  await db.insert(executionTache).values({
    nom: "synchro-drive", intervalleMinutes: 5, derniereReussiteAt: il(120), derniereErreur: "Échec", derniereErreurAt: il(1),
  });
  const d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.connexions[1]).toEqual({ nom: "Google Drive", etat: "attention", texte: "Ne répond pas depuis 2 h" });
  expect(d.phrase).toBe("Google Drive ne répond pas depuis 2 h.");
});

test("version remplacée : comptée et listée une seule fois, comme sur l'écran Documents", async () => {
  n++;
  const [nouvelle] = await db
    .insert(document)
    .values({ paperlessId: n, titre: "Bail (v2)", typeMime: "application/pdf", origine: "depot", creeAt: il(2), indexeAt: il(1) })
    .returning();
  n++;
  await db.insert(document).values({
    paperlessId: n, titre: "Bail (v1)", typeMime: "application/pdf", origine: "depot", creeAt: il(30), indexeAt: il(29), remplacePar: nouvelle!.id,
  });
  let d = await donneesAccueil(jeff, MAINTENANT);
  expect(d.installation).toEqual({ etat: "pas_branchee", documents: 1, boiteBranchee: false });
  expect(d.recents.map((r) => r.titre)).toEqual(["Bail (v2)"]);
  // Relève terminée : « documents archivés » est le même chiffre que la tuile de l'écran Documents.
  await db.insert(curseurImap).values({ boite: "b", uidValidity: 1, uidHaut: 10, uidBas: 1, totalBoite: 10 });
  d = await donneesAccueil(jeff, MAINTENANT);
  const resume = await resumeDocuments();
  expect(resume.archives).toBe(1);
  expect(d.installation).toEqual({ etat: "terminee", gardes: 0, documents: resume.archives, consultables: 1 });
});
