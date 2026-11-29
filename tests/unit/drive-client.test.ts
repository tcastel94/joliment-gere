// Tests du client Google Drive contre un faux serveur node:http (jeton, pagination, export, lecture seule).
import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { creerClientDrive, ErreurDrive, ErreurJetonDrive, PORTEE_DRIVE, URL_JETON } from "@/lib/drive/client";
import type { FichierDrive } from "@/lib/drive/decision";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const COMPTE = { client_email: "sa@projet.iam.exemple.test", private_key: privateKey };

let serveur: Server;
let url: string;
let requetes: { methode: string; chemin: string; auth?: string; corps: string }[] = [];
let statutApi = 200;
let corpsApi = "{}";
let statutJeton = 200;

const brut = (id: string, extra: object = {}) => ({ id, name: `${id}.pdf`, mimeType: "application/pdf", version: "4", modifiedTime: "2026-02-01T08:00:00.000Z", size: "12", parents: ["P"], ...extra });

beforeAll(async () => {
  serveur = createServer(async (req, res) => {
    const morceaux: Buffer[] = [];
    for await (const m of req) morceaux.push(m as Buffer);
    const corps = Buffer.concat(morceaux).toString();
    requetes.push({ methode: req.method ?? "", chemin: req.url ?? "", auth: req.headers.authorization, corps });
    const u = new URL(req.url ?? "", url);
    res.setHeader("content-type", "application/json");
    if (u.pathname === "/token" && statutJeton !== 200) {
      res.statusCode = statutJeton;
      return res.end("{}");
    }
    if (u.pathname === "/token") return res.end(JSON.stringify({ access_token: "AT", expires_in: 3600 }));
    if (statutApi !== 200) {
      res.statusCode = statutApi;
      return res.end(corpsApi);
    }
    if (u.pathname === "/drive/v3/files") {
      return res.end(
        JSON.stringify(
          u.searchParams.get("pageToken") === "p2"
            ? { files: [brut("b")] }
            : { nextPageToken: "p2", files: [brut("a", { md5Checksum: "m", size: undefined })] },
        ),
      );
    }
    if (u.pathname === "/drive/v3/files/doc1/export") {
      res.setHeader("content-type", "application/pdf");
      return res.end("PDFDATA");
    }
    if (u.pathname === "/drive/v3/files/bin1") return res.end("BINDATA");
    if (u.pathname === "/drive/v3/files/P") return res.end(JSON.stringify({ id: "P", name: "Papiers", parents: ["R"] }));
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => serveur.close(() => ok())));
beforeEach(() => {
  requetes = [];
  statutApi = 200;
  corpsApi = "{}";
  statutJeton = 200;
});

const client = () => creerClientDrive(COMPTE, url, `${url}/token`);
const lister = async (c = client()) => {
  const r: FichierDrive[] = [];
  for await (const f of c.listerFichiers()) r.push(f);
  return r;
};

test("le JWT est signé RS256, porte la portée drive.readonly et l'audience du jeton", async () => {
  await lister();
  const post = requetes.find((r) => r.methode === "POST")!;
  const assertion = new URLSearchParams(post.corps).get("assertion")!;
  const [h, c, s] = assertion.split(".") as [string, string, string];
  expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
  const charge = JSON.parse(Buffer.from(c, "base64url").toString());
  expect(charge).toMatchObject({ iss: COMPTE.client_email, scope: "https://www.googleapis.com/auth/drive.readonly", aud: `${url}/token` });
  expect(PORTEE_DRIVE).toBe("https://www.googleapis.com/auth/drive.readonly");
  expect(URL_JETON).toBe("https://oauth2.googleapis.com/token");
  const v = createVerify("RSA-SHA256").update(`${h}.${c}`);
  expect(v.verify(createPublicKey(publicKey), Buffer.from(s, "base64url"))).toBe(true);
});

test("deux pages sont parcourues, avec les paramètres attendus", async () => {
  const fichiers = await lister();
  expect(fichiers.map((f) => f.id)).toEqual(["a", "b"]);
  expect(fichiers[0]).toMatchObject({ md5: "m", taille: null, version: "4", parents: ["P"] });
  expect(fichiers[0]!.modifieAt).toEqual(new Date("2026-02-01T08:00:00.000Z"));
  const liste = requetes.filter((r) => r.chemin.startsWith("/drive/v3/files?"));
  expect(liste).toHaveLength(2);
  const p = new URL(liste[0]!.chemin, url).searchParams;
  expect(p.get("pageSize")).toBe("1000");
  expect(p.get("q")).toBe("trashed = false");
  expect(p.get("supportsAllDrives")).toBe("false");
  expect(p.get("fields")).toBe("nextPageToken,files(id,name,mimeType,md5Checksum,version,modifiedTime,size,parents)");
  expect(liste[0]!.auth).toBe("Bearer AT");
});

test("un Google Doc est exporté en PDF, un binaire téléchargé en alt=media", async () => {
  const c = client();
  const base = { md5: null, version: "1", modifieAt: new Date(), taille: null, parents: [] };
  const doc = await c.telecharger({ ...base, id: "doc1", nom: "Bail", typeMime: "application/vnd.google-apps.document" });
  expect(doc).toMatchObject({ type: "application/pdf", nom: "Bail.pdf" });
  expect(doc.contenu.toString()).toBe("PDFDATA");
  const exp = requetes.find((r) => r.chemin.startsWith("/drive/v3/files/doc1/export"))!;
  expect(new URL(exp.chemin, url).searchParams.get("mimeType")).toBe("application/pdf");
  const bin = await c.telecharger({ ...base, id: "bin1", nom: "a.pdf", typeMime: "application/pdf" });
  expect(bin).toMatchObject({ type: "application/pdf", nom: "a.pdf" });
  expect(requetes.find((r) => r.chemin.startsWith("/drive/v3/files/bin1"))!.chemin).toContain("alt=media");
});

test("toutes les requêtes vers l'API Drive sont des GET ; le seul POST est l'échange de jeton, mis en cache", async () => {
  const c = client();
  await lister(c);
  await c.lireDossier("P");
  await c.telecharger({ id: "bin1", nom: "a", typeMime: "application/pdf", md5: null, version: "1", modifieAt: new Date(), taille: null, parents: [] });
  const api = requetes.filter((r) => r.chemin.startsWith("/drive/"));
  expect(api.length).toBeGreaterThan(3);
  expect(api.every((r) => r.methode === "GET")).toBe(true);
  expect(requetes.filter((r) => r.methode !== "GET").map((r) => r.chemin)).toEqual(["/token"]);
});

test("lireDossier : 404 → null ; 500 → erreur temporaire ; 403 sur un fichier → erreur non temporaire", async () => {
  const c = client();
  expect(await c.lireDossier("inconnu")).toEqual(null);
  statutApi = 500;
  await expect(c.lireDossier("P")).rejects.toMatchObject({ name: "ErreurDrive", temporaire: true, statut: 500 });
  statutApi = 403;
  const f = { id: "bin1", nom: "a", typeMime: "application/pdf", md5: null, version: "1", modifieAt: new Date(), taille: null, parents: [] };
  const e = await c.telecharger(f).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurDrive);
  expect(e).toMatchObject({ temporaire: false, statut: 403 });
});

const fichierTest = { id: "bin1", nom: "a", typeMime: "application/pdf", md5: null, version: "1", modifieAt: new Date(), taille: null, parents: [] };
const corpsRaison = (reason: string) => JSON.stringify({ error: { errors: [{ reason }] } });

test("403 de limitation de débit : temporaire ; exportSizeLimitExceeded : raison exposée, non temporaire", async () => {
  statutApi = 403;
  corpsApi = corpsRaison("userRateLimitExceeded");
  await expect(client().telecharger(fichierTest)).rejects.toMatchObject({ temporaire: true, statut: 403, raison: "userRateLimitExceeded" });
  corpsApi = corpsRaison("exportSizeLimitExceeded");
  await expect(client().telecharger(fichierTest)).rejects.toMatchObject({ temporaire: false, statut: 403, raison: "exportSizeLimitExceeded" });
  corpsApi = corpsRaison("forbidden");
  await expect(client().telecharger(fichierTest)).rejects.toMatchObject({ temporaire: false, raison: "forbidden" });
});

test("échec de l'échange de jeton : classe ErreurJetonDrive distincte", async () => {
  statutJeton = 400;
  const e = await client().telecharger(fichierTest).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurJetonDrive);
  expect(e).toMatchObject({ temporaire: false, statut: 400 });
});
