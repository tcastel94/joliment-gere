// Tests unitaires du tri des mails : règles, boîte du foyer, IA (faux client), seuil de confiance, pannes.
import { expect, test } from "vitest";
import type { RegleTri } from "@/lib/db/schema";
import { ErreurIaIndisponible, ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";
import { adresseNue, classerMail, SEUIL_CONFIANCE_TRI } from "@/lib/mails/tri";

function fauxIa(reponse: unknown): ClientIa & { appels: string[] } {
  const appels: string[] = [];
  return {
    appels,
    async incorporer() {
      throw new Error("non utilisé");
    },
    async discuterJson({ utilisateur, schema }) {
      appels.push(utilisateur);
      if (reponse instanceof Error) throw reponse;
      return schema.parse(reponse);
    },
  };
}

const regle = (type: "expediteur" | "domaine", valeur: string, decision: "foyer" | "ecarte"): RegleTri => ({
  id: "r",
  type,
  valeur,
  decision,
  creePar: null,
  creeAt: new Date(),
});
const mailType = (expediteur = "Pub <promo@exemple.test>", texte = "Bonjour") => ({
  expediteur,
  objet: "Objet",
  texte,
  entetes: { listUnsubscribe: false, precedence: null },
});

test("seuil de confiance : 0,85", () => expect(SEUIL_CONFIANCE_TRI).toBe(0.85));

test("adresseNue extrait et passe en minuscules", () => {
  expect(adresseNue("Jeff <Jeff@Exemple.TEST>")).toBe("jeff@exemple.test");
  expect(adresseNue(" a@b.test ")).toBe("a@b.test");
  expect(adresseNue("Jean Dupont Jean@Exemple.test")).toBe("jean@exemple.test");
});

test("règle domaine « ecarte » gagne sans appel à l'IA, sous-domaine compris", async () => {
  const ia = fauxIa({ categorie: "foyer", confiance: 1 });
  const regles = [regle("domaine", "exemple.test", "ecarte")];
  expect(await classerMail(mailType(), regles, ia, null)).toEqual({ statut: "ecarte", par: "regle" });
  expect(await classerMail(mailType("x@news.exemple.test"), regles, ia, null)).toEqual({ statut: "ecarte", par: "regle" });
  expect(ia.appels).toHaveLength(0);
});

test("un domaine voisin ne correspond pas à la règle", async () => {
  const ia = fauxIa({ categorie: "publicite", confiance: 0.9 });
  await classerMail(mailType("x@contreexemple.test"), [regle("domaine", "exemple.test", "foyer")], ia, null);
  expect(ia.appels).toHaveLength(1);
});

test("la règle expéditeur l'emporte sur la règle domaine", async () => {
  const ia = fauxIa({ categorie: "publicite", confiance: 1 });
  const regles = [regle("domaine", "exemple.test", "ecarte"), regle("expediteur", "promo@exemple.test", "foyer")];
  expect(await classerMail(mailType(), regles, ia, null)).toEqual({ statut: "foyer", par: "regle" });
});

test("mail envoyé par la boîte elle-même : foyer sans IA (casse ignorée)", async () => {
  const ia = fauxIa({ categorie: "publicite", confiance: 1 });
  const d = await classerMail(mailType("Moi <Foyer@Exemple.test>"), [], ia, "foyer@exemple.test");
  expect(d).toEqual({ statut: "foyer", par: "regle" });
  expect(ia.appels).toHaveLength(0);
});

test("IA : publicité 0,95 → écarté ; foyer 0,95 → foyer ; foyer 0,6 → à vérifier", async () => {
  expect(await classerMail(mailType(), [], fauxIa({ categorie: "publicite", confiance: 0.95 }), null)).toEqual({ statut: "ecarte", par: "ia" });
  expect(await classerMail(mailType(), [], fauxIa({ categorie: "foyer", confiance: 0.95 }), null)).toEqual({ statut: "foyer", par: "ia" });
  expect(await classerMail(mailType(), [], fauxIa({ categorie: "foyer", confiance: 0.6 }), null)).toEqual({ statut: "a_verifier", par: "ia" });
});

test("l'IA ne reçoit que les 300 premiers mots", async () => {
  const ia = fauxIa({ categorie: "foyer", confiance: 1 });
  await classerMail(mailType("a@b.test", Array.from({ length: 400 }, (_, i) => `mot${i}`).join(" ")), [], ia, null);
  expect(ia.appels[0]).toContain("mot299");
  expect(ia.appels[0]).not.toContain("mot300");
});

test("réponse invalide → à vérifier ; IA indisponible → l'erreur remonte", async () => {
  expect(await classerMail(mailType(), [], fauxIa(new ErreurIaReponseInvalide()), null)).toEqual({ statut: "a_verifier", par: "ia" });
  await expect(classerMail(mailType(), [], fauxIa(new ErreurIaIndisponible()), null)).rejects.toBeInstanceOf(ErreurIaIndisponible);
});

test("confiance exactement 0,85 : accepté", async () => {
  expect(await classerMail(mailType(), [], fauxIa({ categorie: "foyer", confiance: 0.85 }), null)).toEqual({ statut: "foyer", par: "ia" });
});

test("expéditeur vide : ni règle ni plantage, l'IA décide", async () => {
  const ia = fauxIa({ categorie: "publicite", confiance: 0.9 });
  expect(await classerMail(mailType(""), [regle("domaine", "exemple.test", "foyer")], ia, "foyer@exemple.test")).toEqual({ statut: "ecarte", par: "ia" });
  expect(ia.appels).toHaveLength(1);
});
