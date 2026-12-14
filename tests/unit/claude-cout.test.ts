// Tests du client Claude : formule de coût, forme exacte de la requête (faux fetch, aucun réseau), refus, erreurs
// sans contenu sensible, faux client déterministe.
import { afterEach, expect, test } from "vitest";
import { z } from "zod";
import {
  coutMicrodollars,
  creerClientClaude,
  ErreurClaudeIndisponible,
  ErreurClaudeRefus,
  ErreurClaudeReponseInvalide,
  schemaReponseIa,
} from "@/lib/ia/claude";

test("coût : 4 µ$ par jeton d'entrée, 20 µ$ par jeton de sortie", () => {
  expect(coutMicrodollars(1_000_000, 0)).toBe(4_000_000);
  expect(coutMicrodollars(0, 1_000)).toBe(20_000);
  expect(coutMicrodollars(1000, 100)).toBe(6_000);
});

type Requete = { url: string; entetes: Headers; corps: Record<string, unknown> };
let requetes: Requete[] = [];
afterEach(() => {
  requetes = [];
});

/** Faux fetch : enregistre la requête et renvoie la réponse donnée. */
function fauxFetch(statut: number, corps: unknown): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    requetes.push({
      url: String(url),
      entetes: new Headers(init?.headers),
      corps: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(corps), { status: statut, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const message = (texte: string, stop = "end_turn") => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [{ type: "text", text: texte }],
  stop_reason: stop,
  stop_sequence: null,
  usage: { input_tokens: 1200, output_tokens: 80 },
});

const CLE = "sk-ant-cle-de-test-0000";
const valide = JSON.stringify({ statut: "reponse", reponse: "D'après l'extrait [1].", citations: [1] });

test("la requête suit exactement le contrat (bêta, secours serveur, effort, format JSON, pas de thinking)", async () => {
  const c = creerClientClaude({ cleApi: CLE, modele: "claude-opus-5-5", fetch: fauxFetch(200, message(valide)) });
  const r = await c.repondre({ systeme: "SYS", utilisateur: "USR", schema: schemaReponseIa });
  expect(r).toMatchObject({ reponse: { statut: "reponse", citations: [1] }, entree: 1200, sortie: 80 });
  const [q] = requetes;
  expect(q!.url).toContain("/v1/messages");
  expect(q!.entetes.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
  expect(q!.corps).toMatchObject({
    model: "claude-opus-5-5",
    max_tokens: 4000,
    fallbacks: "default",
    system: "SYS",
    messages: [{ role: "user", content: "USR" }],
    output_config: { effort: "medium", format: { type: "json_schema" } },
  });
  expect(q!.corps).not.toHaveProperty("thinking");
  const schema = (q!.corps.output_config as { format: { schema: Record<string, unknown> } }).format.schema;
  expect(JSON.stringify(schema)).not.toMatch(/\$schema|minimum|maximum/);
  expect(schema).toMatchObject({ type: "object", additionalProperties: false });
});

test("stop_reason « refusal » → ErreurClaudeRefus, avec la consommation", async () => {
  const c = creerClientClaude({ cleApi: CLE, modele: "m", fetch: fauxFetch(200, message("", "refusal")) });
  const e = await c.repondre({ systeme: "s", utilisateur: "u", schema: schemaReponseIa }).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurClaudeRefus);
  expect(e).toMatchObject({ entree: 1200, sortie: 80 });
});

test("JSON hors schéma → ErreurClaudeReponseInvalide, avec la consommation", async () => {
  const c = creerClientClaude({ cleApi: CLE, modele: "m", fetch: fauxFetch(200, message('{"statut":"autre"}')) });
  const e = await c.repondre({ systeme: "s", utilisateur: "u", schema: schemaReponseIa }).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurClaudeReponseInvalide);
  expect(e).toMatchObject({ entree: 1200, sortie: 80 });
});

test("erreur de l'API → message fixe, sans la clé ni le contenu de la requête", async () => {
  for (const statut of [401, 429, 500]) {
    const c = creerClientClaude({
      cleApi: CLE,
      modele: "m",
      fetch: fauxFetch(statut, { type: "error", error: { type: "x", message: `écho ${CLE} QUESTION-SECRETE` } }),
      essais: 0,
    });
    const e = await c.repondre({ systeme: "s", utilisateur: "QUESTION-SECRETE", schema: schemaReponseIa }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErreurClaudeIndisponible);
    expect(String((e as Error).message)).not.toContain(CLE);
    expect(String((e as Error).message)).not.toContain("QUESTION-SECRETE");
  }
});

test("le schéma accepte un zod quelconque pour la validation", async () => {
  const autre = z.object({ statut: z.literal("reponse"), reponse: z.string(), citations: z.array(z.number()) });
  const c = creerClientClaude({ cleApi: CLE, modele: "m", fetch: fauxFetch(200, message(valide)) });
  await expect(c.repondre({ systeme: "s", utilisateur: "u", schema: autre })).resolves.toMatchObject({ entree: 1200 });
});

test("`repondre` accepte un autre schéma que celui de l'assistant (classement des opérations)", async () => {
  const schema = z.object({ classements: z.array(z.object({ n: z.number().int(), categorie: z.enum(["Courses", "Divers"]) })) });
  const corps = JSON.stringify({ classements: [{ n: 1, categorie: "Courses" }] });
  type Classements = z.infer<typeof schema>;
  const c = creerClientClaude<Classements>({ cleApi: CLE, modele: "m", fetch: fauxFetch(200, message(corps)) });
  const r = await c.repondre({ systeme: "s", utilisateur: "u", schema });
  expect(r.reponse.classements).toEqual([{ n: 1, categorie: "Courses" }]);
  // Hors schéma : refusé, avec la consommation (l'appel est facturé).
  const mauvais = creerClientClaude<Classements>({ cleApi: CLE, modele: "m", fetch: fauxFetch(200, message(JSON.stringify({ classements: [{ n: 1, categorie: "Inventée" }] }))) });
  const e = await mauvais.repondre({ systeme: "s", utilisateur: "u", schema }).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurClaudeReponseInvalide);
  expect(e).toMatchObject({ entree: 1200, sortie: 80 });
});
