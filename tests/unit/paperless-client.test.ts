// Tests du client Paperless-ngx contre un faux serveur node:http (port éphémère, aucun réseau réel).
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { creerClientPaperless, ErreurPaperless } from "@/lib/paperless/client";

const JETON = "jeton-secret-de-test-123";
let serveur: Server;
let url: string;
let requetes: { methode: string; chemin: string; auth?: string; corps: string }[] = [];
let reponse: { statut: number; corps: unknown; type?: string } = { statut: 200, corps: {} };

async function lireCorps(req: IncomingMessage): Promise<string> {
  const morceaux: Buffer[] = [];
  for await (const m of req) morceaux.push(m as Buffer);
  return Buffer.concat(morceaux).toString("latin1");
}

beforeAll(async () => {
  serveur = createServer(async (req, res) => {
    const corps = await lireCorps(req);
    requetes.push({ methode: req.method ?? "", chemin: req.url ?? "", auth: req.headers.authorization, corps });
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

test("etatTeleversement : tâche inconnue (liste vide) donne en_cours", async () => {
  reponse = { statut: 200, corps: [] };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "en_cours" });
});

test("etatTeleversement : SUCCESS donne reussi avec related_document", async () => {
  reponse = { statut: 200, corps: [{ status: "SUCCESS", related_document: "17" }] };
  expect(await client().etatTeleversement("u1")).toEqual({ etat: "reussi", documentId: 17 });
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
  expect((e1 as ErreurPaperless).message).not.toContain(JETON);

  reponse = { statut: 403, corps: { detail: "interdit" } };
  const e2 = await client().lireDocument(1).catch((e: unknown) => e);
  expect((e2 as ErreurPaperless).temporaire).toBe(false);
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
