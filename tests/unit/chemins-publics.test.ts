// Tests unitaires des chemins accessibles sans session (le middleware redirige tout le reste vers /connexion).
import { expect, test } from "vitest";
import { estCheminPublic } from "@/lib/auth/chemins-publics";

test.each([
  "/connexion",
  "/connexion/fin",
  "/api/sante",
  "/manifest.webmanifest",
  "/sw.js",
  "/hors-ligne.html",
  "/icones/icone-192.png",
  "/_next/static/chunks/a.js",
  "/favicon.ico",
])("%s est public", (chemin) => expect(estCheminPublic(chemin)).toBe(true));

test.each(["/", "/parametres", "/comptes", "/connexionx", "/api/santex", "/api/sante/x", "/icones", "/sw.js.map", "/api/autre"])(
  "%s exige une session",
  (chemin) => expect(estCheminPublic(chemin)).toBe(false),
);
