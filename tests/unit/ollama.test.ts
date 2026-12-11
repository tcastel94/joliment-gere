// Tests du client Ollama contre un faux serveur node:http (port éphémère, aucun réseau réel) et du faux client déterministe.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { z } from "zod";
import {
  creerClientOllama,
  DIMENSION_EMBEDDING,
  ErreurIaIndisponible,
  ErreurIaReponseInvalide,
} from "@/lib/ia/ollama";
import { clientIaFactice } from "@/lib/ia/factices";

let serveur: Server;
let url: string;
let requetes: { chemin: string; corps: Record<string, unknown> }[] = [];
let reponse: { statut: number; corps: unknown; attenteMs?: number } = { statut: 200, corps: {} };

beforeAll(async () => {
  serveur = createServer(async (req, res) => {
    const morceaux: Buffer[] = [];
    for await (const m of req) morceaux.push(m as Buffer);
    requetes.push({ chemin: req.url ?? "", corps: JSON.parse(Buffer.concat(morceaux).toString("utf8")) });
    if (reponse.attenteMs) await new Promise((ok) => setTimeout(ok, reponse.attenteMs));
    res.statusCode = reponse.statut;
    res.setHeader("content-type", "application/json");
    res.end(typeof reponse.corps === "string" ? reponse.corps : JSON.stringify(reponse.corps));
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
});
afterAll(() => {
  serveur.closeAllConnections();
  return new Promise<void>((ok) => serveur.close(() => ok()));
});
beforeEach(() => {
  requetes = [];
  reponse = { statut: 200, corps: {} };
});

const client = () => creerClientOllama({ url, modele: "modele-test", modeleEmbed: "embed-test" });
const vecteur = (n = DIMENSION_EMBEDDING) => Array.from({ length: n }, (_, i) => i / n);
const schema = z.object({ statut: z.string(), n: z.number() });

test("incorporer envoie /api/embed et renvoie des vecteurs de 1024 dimensions", async () => {
  reponse = { statut: 200, corps: { embeddings: [vecteur(), vecteur()] } };
  const v = await client().incorporer(["a", "b"]);
  expect(v).toHaveLength(2);
  expect(v[0]).toHaveLength(1024);
  expect(requetes[0]!.chemin).toBe("/api/embed");
  expect(requetes[0]!.corps).toEqual({ model: "embed-test", input: ["a", "b"] });
});

test("incorporer lève ErreurIaReponseInvalide si la dimension ou le nombre de vecteurs diffère", async () => {
  reponse = { statut: 200, corps: { embeddings: [vecteur(10)] } };
  await expect(client().incorporer(["a"])).rejects.toBeInstanceOf(ErreurIaReponseInvalide);
  reponse = { statut: 200, corps: { embeddings: [vecteur()] } };
  await expect(client().incorporer(["a", "b"])).rejects.toBeInstanceOf(ErreurIaReponseInvalide);
});

test("discuterJson envoie /api/chat (stream false, format schéma, température 0) et valide via zod", async () => {
  reponse = { statut: 200, corps: { message: { content: JSON.stringify({ statut: "ok", n: 3 }) } } };
  const r = await client().discuterJson({ systeme: "S", utilisateur: "U", schema });
  expect(r).toEqual({ statut: "ok", n: 3 });
  const c = requetes[0]!.corps as Record<string, unknown>;
  expect(requetes[0]!.chemin).toBe("/api/chat");
  expect(c.model).toBe("modele-test");
  expect(c.stream).toBe(false);
  // Sans réflexion : avec qwen3.5:9b, la réflexion fait passer un classement de 0,8 s à 60-100 s (délai dépassé).
  expect(c.think).toBe(false);
  expect(c.options).toEqual({ temperature: 0, num_ctx: 16384 });
  expect(c.messages).toEqual([
    { role: "system", content: "S" },
    { role: "user", content: "U" },
  ]);
  expect((c.format as { type: string }).type).toBe("object");
});

test("discuterJson avec réflexion : appel en flux, morceaux mis bout à bout, réflexion ignorée", async () => {
  const lignes = [
    { message: { content: "", thinking: "je réfléchis" }, done: false },
    { message: { content: '{"statut":"o' }, done: false },
    { message: { content: 'k","n":3}' }, done: false },
    { message: { content: "" }, done: true },
  ];
  reponse = { statut: 200, corps: lignes.map((l) => JSON.stringify(l)).join("\n") + "\n" };
  const r = await client().discuterJson({ systeme: "S", utilisateur: "U", schema, reflexion: true });
  expect(r).toEqual({ statut: "ok", n: 3 });
  expect(requetes[0]!.corps).toMatchObject({ stream: true, think: true });
});

test("flux tronqué (pas de ligne finale) ou erreur annoncée dans le flux : ErreurIaIndisponible, avec sa raison", async () => {
  reponse = { statut: 200, corps: JSON.stringify({ message: { content: '{"statut":"ok","n":3}' }, done: false }) + "\n" };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema, reflexion: true })).rejects.toMatchObject({ name: "ErreurIaIndisponible", raison: "reseau" });
  reponse = { statut: 200, corps: JSON.stringify({ error: "panne" }) + "\n" };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema, reflexion: true })).rejects.toMatchObject({ name: "ErreurIaIndisponible", raison: "serveur" });
  // Raisons des pannes sans flux : délai, 5xx.
  reponse = { statut: 200, corps: { message: { content: "{}" } }, attenteMs: 500 };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema, delaiMs: 50 })).rejects.toMatchObject({ raison: "delai", delai: true });
  reponse = { statut: 503, corps: {} };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema })).rejects.toMatchObject({ raison: "serveur", delai: false });
});

test("discuterJson : JSON illisible ou hors schéma donne ErreurIaReponseInvalide", async () => {
  reponse = { statut: 200, corps: { message: { content: "pas du json" } } };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema })).rejects.toBeInstanceOf(ErreurIaReponseInvalide);
  reponse = { statut: 200, corps: { message: { content: JSON.stringify({ statut: 1 }) } } };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema })).rejects.toBeInstanceOf(ErreurIaReponseInvalide);
});

test("délai dépassé, 5xx ou serveur injoignable donnent ErreurIaIndisponible", async () => {
  reponse = { statut: 200, corps: { message: { content: "{}" } }, attenteMs: 500 };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema, delaiMs: 50 })).rejects.toBeInstanceOf(
    ErreurIaIndisponible,
  );
  reponse = { statut: 503, corps: {} };
  await expect(client().incorporer(["a"])).rejects.toBeInstanceOf(ErreurIaIndisponible);
  const mort = creerClientOllama({ url: "http://127.0.0.1:1", modele: "m", modeleEmbed: "e" });
  await expect(mort.incorporer(["a"])).rejects.toBeInstanceOf(ErreurIaIndisponible);
});

test("modèle absent (404, ou 400 « model not found ») : ErreurIaIndisponible (configuration), jamais une réponse invalide", async () => {
  reponse = { statut: 404, corps: { error: 'model "embed-test" not found, try pulling it first' } };
  const e404 = await client().incorporer(["a"]).catch((e: unknown) => e);
  expect(e404).toBeInstanceOf(ErreurIaIndisponible);
  expect((e404 as ErreurIaIndisponible).delai).toBe(false);
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema })).rejects.toBeInstanceOf(ErreurIaIndisponible);
  reponse = { statut: 400, corps: { error: 'model "modele-test" not found, try pulling it first' } };
  await expect(client().discuterJson({ systeme: "S", utilisateur: "U", schema })).rejects.toBeInstanceOf(ErreurIaIndisponible);
  reponse = { statut: 401, corps: {} };
  await expect(client().incorporer(["a"])).rejects.toBeInstanceOf(ErreurIaIndisponible);
  // Un autre 400 reste une réponse invalide (la demande elle-même est en cause).
  reponse = { statut: 400, corps: { error: "invalid input" } };
  await expect(client().incorporer(["a"])).rejects.toBeInstanceOf(ErreurIaReponseInvalide);
});

test("seul un délai dépassé est marqué « delai » ; serveur injoignable, 5xx et annulation ne le sont pas", async () => {
  reponse = { statut: 200, corps: { message: { content: "{}" } }, attenteMs: 500 };
  const expiree = await client().discuterJson({ systeme: "S", utilisateur: "U", schema, delaiMs: 50 }).catch((e: unknown) => e);
  expect(expiree).toBeInstanceOf(ErreurIaIndisponible);
  expect((expiree as ErreurIaIndisponible).delai).toBe(true);
  reponse = { statut: 503, corps: {} };
  expect(((await client().incorporer(["a"]).catch((e: unknown) => e)) as ErreurIaIndisponible).delai).toBe(false);
  const mort = creerClientOllama({ url: "http://127.0.0.1:1", modele: "m", modeleEmbed: "e" });
  expect(((await mort.incorporer(["a"]).catch((e: unknown) => e)) as ErreurIaIndisponible).delai).toBe(false);
  expect(((await client().incorporer(["a"], AbortSignal.abort()).catch((e: unknown) => e)) as ErreurIaIndisponible).delai).toBe(false);
});

test("un signal déjà déclenché donne ErreurIaIndisponible", async () => {
  await expect(client().incorporer(["a"], AbortSignal.abort())).rejects.toBeInstanceOf(ErreurIaIndisponible);
});

// --- faux client ---
const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);

test("faux client : vecteurs unitaires déterministes, plus proches quand les mots sont partagés", async () => {
  const [a, b, c] = await clientIaFactice.incorporer(["Facture électricité mars", "facture électricité avril", "contrat assurance"]);
  expect(a).toHaveLength(1024);
  expect(cos(a!, a!)).toBeCloseTo(1);
  expect(cos(a!, b!)).toBeGreaterThan(cos(a!, c!));
  expect((await clientIaFactice.incorporer(["Facture électricité mars"]))[0]).toEqual(a);
});

test("faux client : [panne], [incertain] et réponses prédéfinies", async () => {
  const reponseSchema = z.object({
    statut: z.enum(["reponse", "pas_de_reponse_fiable"]),
    reponse: z.string(),
    citations: z.array(z.number()),
  });
  await expect(clientIaFactice.discuterJson({ systeme: "", utilisateur: "x [panne]", schema: reponseSchema })).rejects.toBeInstanceOf(
    ErreurIaIndisponible,
  );
  expect((await clientIaFactice.discuterJson({ systeme: "", utilisateur: "x [incertain]", schema: reponseSchema })).statut).toBe(
    "pas_de_reponse_fiable",
  );
  expect((await clientIaFactice.discuterJson({ systeme: "", utilisateur: "x", schema: reponseSchema })).citations).toEqual([1]);
  const classe = z.object({ categorie: z.string(), confiance: z.number() });
  expect((await clientIaFactice.discuterJson({ systeme: "", utilisateur: "x", schema: classe })).categorie).toBe("foyer");
  await expect(
    clientIaFactice.discuterJson({ systeme: "", utilisateur: "x", schema: z.object({ autre: z.boolean() }) }),
  ).rejects.toBeInstanceOf(ErreurIaReponseInvalide);
});
