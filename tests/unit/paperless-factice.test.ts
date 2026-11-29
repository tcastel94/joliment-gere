// Tests du faux client Paperless en mémoire et de la branche JG_CONNECTEURS_FACTICES de obtenirClientPaperless.
import { afterEach, expect, test, vi } from "vitest";
import { clientPaperlessFactice as f } from "@/lib/paperless/factice";
import { ErreurPaperless, obtenirClientPaperless } from "@/lib/paperless/client";

afterEach(() => vi.unstubAllEnvs());

const fichier = (txt: string, type = "text/plain") => ({ nom: "a.txt", type, contenu: Buffer.from(txt), titre: "T-" + txt });

test("identifiants croissants, puis doublon avec l'identifiant d'origine pour les mêmes octets", async () => {
  const u1 = await f.televerser(fichier("premier"));
  const u2 = await f.televerser(fichier("second"));
  const e1 = await f.etatTeleversement(u1);
  const e2 = await f.etatTeleversement(u2);
  expect(e1.etat).toBe("reussi");
  expect(e2.etat).toBe("reussi");
  if (e1.etat !== "reussi" || e2.etat !== "reussi") throw new Error("inattendu");
  expect(e2.documentId).toBe(e1.documentId + 1);
  const u3 = await f.televerser(fichier("premier"));
  expect(await f.etatTeleversement(u3)).toEqual({ etat: "doublon", documentId: e1.documentId });
});

test("lireDocument : texte UTF-8 pour text/plain (même avec charset), phrase fixe sinon", async () => {
  const t = await f.etatTeleversement(await f.televerser(fichier("bonjour é", "text/plain; charset=utf-8")));
  const p = await f.etatTeleversement(await f.televerser(fichier("%PDF", "application/pdf")));
  if (t.etat !== "reussi" || p.etat !== "reussi") throw new Error("inattendu");
  const dt = await f.lireDocument(t.documentId);
  expect(dt.contenu).toBe("bonjour é");
  expect(dt.titre).toBe("T-bonjour é");
  expect((await f.lireDocument(p.documentId)).contenu).not.toBe("%PDF");
});

test("telechargerOriginal : octets stockés ; identifiant inconnu = petit PDF valide", async () => {
  const t = await f.etatTeleversement(await f.televerser(fichier("octets")));
  if (t.etat !== "reussi") throw new Error("inattendu");
  const o = await f.telechargerOriginal(t.documentId);
  expect(await new Response(o.contenu).text()).toBe("octets");
  const inconnu = await f.telechargerOriginal(987654);
  expect(inconnu.type).toBe("application/pdf");
  expect((await new Response(inconnu.contenu).text()).startsWith("%PDF-")).toBe(true);
});

test("lireDocument d'un identifiant inconnu lève une ErreurPaperless définitive", async () => {
  const e = await f.lireDocument(987654).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ErreurPaperless);
  expect((e as ErreurPaperless).temporaire).toBe(false);
});

test("obtenirClientPaperless renvoie le faux client unique si JG_CONNECTEURS_FACTICES=1", async () => {
  vi.stubEnv("JG_CONNECTEURS_FACTICES", "1");
  vi.stubEnv("DATABASE_URL", "postgres://x@127.0.0.1:5434/jg_test");
  vi.stubEnv("JG_CLE_MAITRE", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("JG_URL_PUBLIQUE", "http://127.0.0.1:3100");
  vi.resetModules();
  const { obtenirClientPaperless: obtenir } = await import("@/lib/paperless/client");
  const { clientPaperlessFactice } = await import("@/lib/paperless/factice");
  expect(await obtenir()).toBe(clientPaperlessFactice);
  expect(await obtenir()).toBe(await obtenir());
  expect(obtenirClientPaperless).toBeTypeOf("function");
});

test("supprimerDocument : le document disparaît, l'opération est rejouable et le contenu peut être renvoyé", async () => {
  const e = await f.etatTeleversement(await f.televerser(fichier("a-supprimer")));
  if (e.etat !== "reussi") throw new Error("inattendu");
  await f.supprimerDocument(e.documentId);
  await f.supprimerDocument(e.documentId);
  await expect(f.lireDocument(e.documentId)).rejects.toBeInstanceOf(ErreurPaperless);
  expect((await f.etatTeleversement(await f.televerser(fichier("a-supprimer")))).etat).toBe("reussi");
});
