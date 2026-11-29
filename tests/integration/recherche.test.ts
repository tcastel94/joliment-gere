// Tests d'intégration de la recherche hybride (sens + mots) : ordre, mots exacts, pertinence, limite, sources exclues.
import { beforeEach, expect, test, vi } from "vitest";
import { db } from "@/lib/db";
import { document, fragment, mail } from "@/lib/db/schema";
import { DIMENSION_EMBEDDING, ErreurIaIndisponible, type ClientIa } from "@/lib/ia/ollama";
import { clientIaFactice } from "@/lib/ia/factices";
import { rechercher, rechercherDetaille, SEUIL_PERTINENCE } from "@/lib/index/recherche";

/** Vecteur unitaire sur l'axe i : deux axes différents sont orthogonaux (similarité 0). */
const axe = (i: number) => Array.from({ length: DIMENSION_EMBEDDING }, (_, k) => (k === i ? 1 : 0));
/** Mélange de deux axes (a pèse `poids`) : similarité avec l'axe a = poids / norme. */
const melange = (a: number, b: number, poids: number) =>
  Array.from({ length: DIMENSION_EMBEDDING }, (_, k) => (k === a ? poids : k === b ? 1 - poids : 0));
const iaSurAxe = (i: number): ClientIa => ({ ...clientIaFactice, incorporer: async (t) => t.map(() => axe(i)) });

let n = 0;
async function creerDoc(o: { titre?: string; remplace?: boolean } = {}) {
  n++;
  const [d] = await db
    .insert(document)
    .values({ paperlessId: 5000 + n, titre: o.titre ?? `Doc ${n}`, typeMime: "text/plain", origine: "depot", remplacePar: o.remplace ? crypto.randomUUID() : null })
    .returning();
  return d!.id;
}
async function creerFragment(documentId: string, texte: string, vecteur: number[], position = 0) {
  const [f] = await db.insert(fragment).values({ sourceType: "document", documentId, position, texte, vecteur }).returning();
  return f!.id;
}

beforeEach(async () => {
  await db.delete(fragment);
  await db.delete(document);
  await db.delete(mail);
});

test("le fragment le plus proche arrive premier, avec sa similarité", async () => {
  const d = await creerDoc({ titre: "Taxe foncière" });
  const proche = await creerFragment(d, "alpha beta", axe(0), 0);
  await creerFragment(d, "gamma delta", melange(0, 1, 0.3), 1);
  await creerFragment(d, "epsilon zeta", axe(2), 2);
  const r = await rechercher("question sans mot commun", { limite: 5, ia: iaSurAxe(0) });
  expect(r[0]!.fragmentId).toBe(proche);
  expect(r[0]!.similarite).toBeCloseTo(1, 5);
  expect(r[0]!.source).toMatchObject({ type: "document", id: d, titre: "Taxe foncière" });
  expect(r[0]!.pertinent).toBe(true);
  expect(r[0]!.motsCles).toBe(false);
});

test("un fragment sans proximité mais avec le mot exact est trouvé et pertinent", async () => {
  const d = await creerDoc();
  await creerFragment(d, "Courrier de la mairie de Rugny pour la voirie", axe(5), 0);
  await creerFragment(d, "autre chose", axe(0), 1);
  const r = await rechercher("Rugny", { limite: 5, ia: iaSurAxe(0) });
  const trouve = r.find((x) => x.texte.includes("Rugny"))!;
  expect(trouve).toBeDefined();
  expect(trouve.similarite).toBeLessThan(SEUIL_PERTINENCE);
  expect(trouve.motsCles).toBe(true);
  expect(trouve.pertinent).toBe(true);
});

test("un fragment loin et sans mot commun n'est pas pertinent", async () => {
  const d = await creerDoc();
  await creerFragment(d, "recette de cuisine", axe(7));
  const r = await rechercher("assurance habitation", { limite: 5, ia: iaSurAxe(0) });
  expect(r).toHaveLength(1);
  expect(r[0]!.pertinent).toBe(false);
  expect(r[0]!.motsCles).toBe(false);
});

test("la limite est respectée", async () => {
  const d = await creerDoc();
  for (let i = 0; i < 6; i++) await creerFragment(d, `texte ${i}`, melange(0, 1, 0.9 - i * 0.1), i);
  expect(await rechercher("zzz", { limite: 3, ia: iaSurAxe(0) })).toHaveLength(3);
});

test("un fragment de document remplacé n'est jamais renvoyé", async () => {
  const vieux = await creerDoc({ remplace: true });
  const actuel = await creerDoc();
  await creerFragment(vieux, "contrat Rugny ancien", axe(0));
  const bon = await creerFragment(actuel, "contrat Rugny récent", axe(0));
  const r = await rechercher("Rugny", { limite: 10, ia: iaSurAxe(0) });
  expect(r.map((x) => x.fragmentId)).toEqual([bon]);
});

test("un fragment de mail non foyer n'est jamais renvoyé ; un mail foyer expose son expéditeur", async () => {
  const [pub] = await db.insert(mail).values({ gmMsgid: "r1", uid: 1, filId: "f", expediteur: "p@exemple.test", objet: "Promo", texte: "x", statut: "ecarte", dateMail: new Date() }).returning();
  const [foy] = await db.insert(mail).values({ gmMsgid: "r2", uid: 2, filId: "f", expediteur: "m@exemple.test", objet: "Facture", texte: "x", statut: "foyer", dateMail: new Date() }).returning();
  await db.insert(fragment).values({ sourceType: "mail", mailId: pub!.id, position: 0, texte: "promo", vecteur: axe(0) });
  const f = await db.insert(fragment).values({ sourceType: "mail", mailId: foy!.id, position: 0, texte: "facture", vecteur: axe(0) }).returning();
  const r = await rechercher("facture", { limite: 10, ia: iaSurAxe(0) });
  expect(r.map((x) => x.fragmentId)).toEqual([f[0]!.id]);
  expect(r[0]!.source).toMatchObject({ type: "mail", id: foy!.id, objet: "Facture", expediteur: "m@exemple.test" });
});

test("question vide : tableau vide sans appeler l'IA", async () => {
  const incorporer = vi.fn(async () => [axe(0)]);
  expect(await rechercher("   ", { limite: 5, ia: { ...clientIaFactice, incorporer } })).toEqual([]);
  expect(incorporer).not.toHaveBeenCalled();
});

test("Ollama injoignable pour le vecteur de la question : repli sur les mots exacts seulement", async () => {
  const d = await creerDoc({ titre: "Assurance" });
  const avecMots = await creerFragment(d, "contrat assurance habitation renouvelé", axe(0), 0);
  await creerFragment(d, "recette de cuisine", axe(0), 1); // proche par le sens, mais sans les mots
  const iaMorte: ClientIa = {
    ...clientIaFactice,
    incorporer: async () => {
      throw new ErreurIaIndisponible();
    },
  };
  const r = await rechercherDetaille("assurance habitation", { limite: 10, ia: iaMorte });
  expect(r.parMotsSeulement).toBe(true);
  expect(r.fragments.map((x) => x.fragmentId)).toEqual([avecMots]);
  expect(r.fragments[0]).toMatchObject({ motsCles: true, pertinent: true, similarite: 0 });
  expect(await rechercher("assurance habitation", { limite: 10, ia: iaMorte })).toHaveLength(1);
  expect(await rechercher("piscine", { limite: 10, ia: iaMorte })).toEqual([]);
  expect((await rechercherDetaille("assurance", { limite: 10, ia: iaSurAxe(0) })).parMotsSeulement).toBe(false);
});

test("repli sans Ollama : une question en langage courant trouve les fragments qui n'ont qu'une partie des mots", async () => {
  const d = await creerDoc({ titre: "EDF" });
  const deuxMots = await creerFragment(d, "Votre facture EDF de mars est disponible", axe(0), 0);
  const unMot = await creerFragment(d, "Relevé de compteur EDF", axe(0), 1);
  await creerFragment(d, "recette de cuisine", axe(0), 2);
  const iaMorte: ClientIa = {
    ...clientIaFactice,
    incorporer: async () => {
      throw new ErreurIaIndisponible();
    },
  };
  // « montant » n'apparaît dans aucun fragment : en ET, rien ne serait trouvé.
  const r = await rechercherDetaille("Quel est le montant de la facture EDF de mars ?", { limite: 10, ia: iaMorte });
  expect(r.parMotsSeulement).toBe(true);
  // Le fragment qui partage le plus de mots arrive en premier ; celui sans mot commun n'est jamais renvoyé.
  expect(r.fragments.map((x) => x.fragmentId)).toEqual([deuxMots, unMot]);
  // Une question faite seulement de mots vides ne renvoie rien (et ne plante pas).
  expect((await rechercherDetaille("le la de", { limite: 10, ia: iaMorte })).fragments).toEqual([]);
});

test("recherche normale : les mots-clés restent exigés en entier (ET) quand Ollama répond", async () => {
  const d = await creerDoc({ titre: "EDF" });
  await creerFragment(d, "Relevé de compteur EDF", axe(1), 0);
  const r = await rechercher("montant facture EDF", { limite: 10, ia: iaSurAxe(0) });
  expect(r.find((x) => x.motsCles)).toBeUndefined();
});
