// Tests du client Paperless-ngx contre un faux serveur node:http (port éphémère, aucun réseau réel).
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { creerClientPaperless, ErreurPaperless } from "@/lib/paperless/client";

const JETON = "jeton-secret-de-test-123";
let serveur: Server;
let url: string;
let requetes: { methode: string; chemin: string; auth?: string; accept?: string; corps: string }[] = [];
let reponse: { statut: number; corps: unknown; type?: string } = { statut: 200, corps: {} };

async function lireCorps(req: IncomingMessage): Promise<string> {
  const morceaux: Buffer[] = [];
  for await (const m of req) morceaux.push(m as Buffer);
  return Buffer.concat(morceaux).toString("latin1");
}

beforeAll(async () => {
  serveur = createServer(async (req, res) => {
    const corps = await lireCorps(req);
    requetes.push({ methode: req.method ?? "", chemin: req.url ?? "", auth: req.headers.authorization, accept: req.headers.accept, corps });
    res.statusCode = reponse.statut;
    res.setHeader("content-type", reponse.type ?? "application/json");
    res.end(typeof reponse.corps === "string" ? reponse.corps : JSON.stringify(reponse.corps));
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => serveur.close(() => ok())));
beforeEach(() => {
  requetes = [];
  reponse = { statut: 200, corps: {} };
});

const client = () => creerClientPaperless({ url, jeton: JETON });

test("televerser envoie le multipart avec l'en-tête Token et renvoie l'uuid", async () => {
  reponse = { statut: 200, corps: JSON.stringify("00000000-aaaa-bbbb-cccc-000000000001") };
  const uuid = await client().televerser({
    nom: "facture.pdf",
    type: "application/pdf",
    contenu: Buffer.from("%PDF-test"),
    titre: "Ma facture",
    creeLe: new Date("2026-03-04T10:00:00Z"),
  });
  expect(uuid).toBe("00000000-aaaa-bbbb-cccc-000000000001");
  const r = requetes[0]!;
  expect(r.methode).toBe("POST");
  expect(r.chemin).toBe("/api/documents/post_document/");
  expect(r.auth).toBe(`Token ${JETON}`);
  // Paperless 3.5.1 refuse la version 5 (406 « Invalid version ») ; la version 9 garde la forme attendue des tâches.
  expect(r.accept).toBe("application/json; version=9");
  expect(r.corps).toContain('name="document"');
  expect(r.corps).toContain("facture.pdf");
  expect(r.corps).toContain("Ma facture");
  expect(r.corps).toContain("2026-03-04");
});

test("etatTeleversement : PENDING et STARTED donnent en_cours", async () => {
  for (const status of ["PENDING", "STARTED"]) {
    reponse = { statut: 200, corps: [{ task_id: "u1", status }] };
    expect(await client().etatTeleversement("u1")).toEqual({ etat: "en_cours" });
  }
  expect(requetes[0]!.chemin).toBe("/api/tasks/?task_id=u1");
});

test("etatTeleversement : tâche inconnue (liste vide) donne inconnue", async () => {
  reponse = { statut: 200, corps: [] };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "inconnue" });
});

test("etatTeleversement : SUCCESS donne reussi avec related_document", async () => {
  reponse = { statut: 200, corps: [{ status: "SUCCESS", related_document: "17" }] };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "reussi", documentId: 17 });
});

test("etatTeleversement : refus de doublon au format de Paperless 3 (réponse réelle, API 9)", async () => {
  // Réponse relevée sur le NAS le 03/12/2026 (titre remplacé) : plus de « (#n) » dans la phrase, et l'identifiant
  // du document existant est aussi donné par `related_document`.
  reponse = {
    statut: 200,
    corps: [
      {
        task_name: "consume_file",
        status: "FAILURE",
        result: "Not consuming: It is a duplicate of document #4",
        related_document: 4,
        duplicate_documents: [{ id: 4, title: "Titre", deleted_at: null }],
      },
    ],
  };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "doublon", documentId: 4 });
});

test("doublon : `related_document` fait foi quand il est renseigné, la phrase ne sert que de repli", async () => {
  reponse = {
    statut: 200,
    corps: [{ status: "FAILURE", result: "Not consuming: It is a duplicate of document #4", related_document: 9 }],
  };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "doublon", documentId: 9 });
});

test("etatTeleversement : FAILURE duplicate donne doublon avec l'identifiant", async () => {
  reponse = {
    statut: 200,
    corps: [{ status: "FAILURE", result: "facture.pdf: Not consuming facture.pdf: It is a duplicate of Ancien (#42)" }],
  };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "doublon", documentId: 42 });
});

test("etatTeleversement : autre FAILURE donne echec", async () => {
  reponse = { statut: 200, corps: [{ status: "FAILURE", result: "Fichier illisible" }] };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "echec", raison: "Fichier illisible" });
});

test("lireDocument traduit la réponse", async () => {
  reponse = {
    statut: 200,
    corps: { id: 5, title: "Titre", content: "Texte OCR", mime_type: "application/pdf", created: "2026-03-04" },
  };
  const d = await client().lireDocument(5);
  expect(d).toMatchObject({ id: 5, titre: "Titre", contenu: "Texte OCR", typeMime: "application/pdf" });
  expect(d.creeLe).toBeInstanceOf(Date);
  expect(requetes[0]!.chemin).toBe("/api/documents/5/");
});

test("telechargerOriginal renvoie un flux, le type et le nom", async () => {
  reponse = { statut: 200, corps: "contenu-binaire", type: "application/pdf" };
  const o = await client().telechargerOriginal(5);
  expect(requetes[0]!.chemin).toBe("/api/documents/5/download/?original=true");
  expect(o.type).toBe("application/pdf");
  expect(await new Response(o.contenu).text()).toBe("contenu-binaire");
});

test("un 502 donne une erreur temporaire, un 403 une erreur définitive, sans jamais citer le jeton", async () => {
  reponse = { statut: 502, corps: "bad gateway" };
  const e1 = await client().lireDocument(1).catch((e: unknown) => e);
  expect(e1).toBeInstanceOf(ErreurPaperless);
  expect((e1 as ErreurPaperless).temporaire).toBe(true);
  expect((e1 as ErreurPaperless).statut).toBe(502);
  expect((e1 as ErreurPaperless).message).not.toContain(JETON);

  reponse = { statut: 403, corps: { detail: "interdit" } };
  const e2 = await client().lireDocument(1).catch((e: unknown) => e);
  expect((e2 as ErreurPaperless).temporaire).toBe(false);
  expect((e2 as ErreurPaperless).statut).toBe(403);
  expect((e2 as ErreurPaperless).message).not.toContain(JETON);
});

test("429 est temporaire ; erreur réseau est temporaire et sans jeton", async () => {
  reponse = { statut: 429, corps: "" };
  const e = await client().lireDocument(1).catch((x: unknown) => x);
  expect((e as ErreurPaperless).temporaire).toBe(true);
  const mort = creerClientPaperless({ url: "http://127.0.0.1:1", jeton: JETON });
  const e2 = await mort.lireDocument(1).catch((x: unknown) => x);
  expect(e2).toBeInstanceOf(ErreurPaperless);
  expect((e2 as ErreurPaperless).temporaire).toBe(true);
  expect((e2 as ErreurPaperless).message).not.toContain(JETON);
});

// --- Tour de correction 1 ---

test("SUCCESS sans related_document (null, vide, 0) donne echec, jamais documentId 0", async () => {
  for (const related_document of [null, "", 0, "0", undefined]) {
    reponse = { statut: 200, corps: [{ status: "SUCCESS", related_document }] };
    const e = await client().etatTeleversement("u1");
    expect(e.etat).toBe("echec");
  }
});

test("doublon détecté d'après le texte, quel que soit le statut (SUCCESS ou FAILURE, avec préfixe et suffixe)", async () => {
  const texte = "f.pdf: Not consuming f.pdf: It is a duplicate of Ancien (#7) Note: existing document is in the trash.";
  for (const status of ["SUCCESS", "FAILURE"]) {
    reponse = { statut: 200, corps: [{ status, result: texte, related_document: null }] };
    expect(await client().etatTeleversement("u1")).toEqual({ etat: "doublon", documentId: 7 });
  }
});

test("doublon : l'identifiant est le dernier « (#n) », même si le nom ou le titre contient « #12 »", async () => {
  const texte = "Facture #12.pdf: Not consuming Facture #12.pdf: It is a duplicate of Facture #12 (#34)";
  reponse = { statut: 200, corps: [{ status: "FAILURE", result: texte }] };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "doublon", documentId: 34 });
  const titreAvecParentheses = "a (#5).pdf: Not consuming a (#5).pdf: It is a duplicate of a (#5) (#61) Note: existing document is in the trash.";
  reponse = { statut: 200, corps: [{ status: "SUCCESS", result: titreAvecParentheses, related_document: null }] };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "doublon", documentId: 61 });
});

test("REVOKED donne echec", async () => {
  reponse = { statut: 200, corps: [{ status: "REVOKED" }] };
  expect((await client().etatTeleversement("u1")).etat).toBe("echec");
});

test("etatTeleversement accepte une réponse paginée { results: [...] }", async () => {
  reponse = { statut: 200, corps: { count: 1, results: [{ status: "SUCCESS", related_document: 9 }] } };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "reussi", documentId: 9 });
});

test("un corps 200 qui n'est pas du JSON donne une erreur définitive", async () => {
  reponse = { statut: 200, corps: "<html>pas du json</html>", type: "text/html" };
  const e = await client().lireDocument(1).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurPaperless);
  expect((e as ErreurPaperless).temporaire).toBe(false);
  const e2 = await client().etatTeleversement("u").catch((x: unknown) => x);
  expect(e2).toBeInstanceOf(ErreurPaperless);
});

test("délai dépassé pendant la lecture du corps : erreur temporaire", async () => {
  const lent = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.write("[");
    // le corps ne se termine jamais
  });
  await new Promise<void>((ok) => lent.listen(0, "127.0.0.1", ok));
  const u = `http://127.0.0.1:${(lent.address() as AddressInfo).port}`;
  const c = creerClientPaperless({ url: u, jeton: JETON }, { delaiMs: 150 });
  const e = await c.lireDocument(1).catch((x: unknown) => x);
  lent.closeAllConnections();
  await new Promise<void>((ok) => lent.close(() => ok()));
  expect(e).toBeInstanceOf(ErreurPaperless);
  expect((e as ErreurPaperless).temporaire).toBe(true);
});

test("le délai ne coupe pas le flux d'un téléchargement une fois les en-têtes reçus", async () => {
  const flux = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/pdf" });
    res.write("debut-");
    setTimeout(() => res.end("fin"), 400);
  });
  await new Promise<void>((ok) => flux.listen(0, "127.0.0.1", ok));
  const u = `http://127.0.0.1:${(flux.address() as AddressInfo).port}`;
  const c = creerClientPaperless({ url: u, jeton: JETON }, { delaiMs: 150 });
  const o = await c.telechargerOriginal(1);
  const texte = await new Response(o.contenu).text();
  await new Promise<void>((ok) => flux.close(() => ok()));
  expect(texte).toBe("debut-fin");
});

test("l'annulation par l'appelant reste active sur le flux de téléchargement", async () => {
  const flux = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/pdf" });
    res.write("debut");
  });
  await new Promise<void>((ok) => flux.listen(0, "127.0.0.1", ok));
  const u = `http://127.0.0.1:${(flux.address() as AddressInfo).port}`;
  const ac = new AbortController();
  const o = await creerClientPaperless({ url: u, jeton: JETON }).telechargerOriginal(1, ac.signal);
  const lecture = new Response(o.contenu).text().catch((x: unknown) => x);
  setTimeout(() => ac.abort(), 50);
  const r = await lecture;
  flux.closeAllConnections();
  await new Promise<void>((ok) => flux.close(() => ok()));
  expect(r).toBeInstanceOf(Error);
});

test("supprimerDocument : DELETE du document puis vidage de la corbeille pour ce seul document", async () => {
  reponse = { statut: 204, corps: "" };
  await client().supprimerDocument(7);
  expect(requetes.map((r) => `${r.methode} ${r.chemin}`)).toEqual(["DELETE /api/documents/7/", "POST /api/trash/"]);
  expect(JSON.parse(requetes[1]!.corps)).toEqual({ documents: [7], action: "empty" });
  expect(requetes[0]!.auth).toBe(`Token ${JETON}`);
});

test("supprimerDocument : un document déjà absent (404) n'est pas une erreur ; un 500 est une erreur temporaire", async () => {
  reponse = { statut: 404, corps: { detail: "introuvable" } };
  await expect(client().supprimerDocument(8)).resolves.toBeUndefined();
  reponse = { statut: 500, corps: "" };
  const e = await client().supprimerDocument(8).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurPaperless);
  expect((e as ErreurPaperless).temporaire).toBe(true);
});
