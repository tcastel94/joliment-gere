// Tests unitaires du middleware : redirection sans cookie, cookie de session repoussé sur une vraie navigation GET,
// jamais sur un préchargement (prefetch de <Link>), dont la réponse tardive pourrait recréer un cookie effacé.
import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { middleware } from "@/middleware";

const BASE = "http://127.0.0.1:3100";

function requete(chemin: string, entetes: Record<string, string> = {}, methode = "GET"): NextRequest {
  return new NextRequest(`${BASE}${chemin}`, { method: methode, headers: { cookie: "jg_session=jeton-test", ...entetes } });
}

test("sans cookie → redirection vers /connexion", () => {
  const r = middleware(new NextRequest(`${BASE}/reglages`));
  expect(r.status).toBe(307);
  expect(new URL(r.headers.get("location") ?? "").pathname).toBe("/connexion");
});

test("sans cookie, une route d'API répond 401 sans redirection", () => {
  const r = middleware(new NextRequest(`${BASE}/api/documents/x/fichier`));
  expect(r.status).toBe(401);
  expect(r.headers.get("location")).toBeNull();
});

test("navigation GET → cookie de session repoussé", () => {
  expect(middleware(requete("/reglages")).cookies.get("jg_session")?.value).toBe("jeton-test");
});

test("POST → cookie jamais repoussé", () => {
  expect(middleware(requete("/reglages", {}, "POST")).cookies.get("jg_session")).toBeUndefined();
});

test.each<Record<string, string>>([
  { "next-router-prefetch": "1" },
  { purpose: "prefetch" },
  { "sec-purpose": "prefetch" },
  { "sec-purpose": "prefetch;prerender" },
])("préchargement %o → cookie jamais repoussé", (entetes) => {
  const r = middleware(requete("/reglages", entetes));
  expect(r.status).toBe(200);
  expect(r.cookies.get("jg_session")).toBeUndefined();
});
