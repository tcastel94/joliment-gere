// Tests d'intégration de `questionsCitant` : questions répondues qui citent un mail ou un document (carte « Cité dans
// une réponse » de la page d'un mail), de la plus récente à la plus ancienne, sans les questions sans réponse.
import { beforeEach, expect, test } from "vitest";
import { questionsCitant } from "@/lib/assistant/citations";
import { db } from "@/lib/db";
import { question, utilisateur } from "@/lib/db/schema";

const MAIL = "aaaaaaaa-0000-4000-8000-0000000000a1";
const AUTRE = "aaaaaaaa-0000-4000-8000-0000000000a2";
let uid = "";

beforeEach(async () => {
  await db.delete(question);
  await db.delete(utilisateur);
  const [u] = await db.insert(utilisateur).values({ email: "citations@exemple.test", nomAffiche: "Citations", hashMdp: "x" }).returning();
  uid = u!.id;
});

test("seules les questions répondues qui citent ce mail, plus récentes d'abord, au plus `limite`", async () => {
  const source = (type: "mail" | "document", id: string) => ({ fragmentId: "f", type, id });
  await db.insert(question).values([
    { utilisateurId: uid, texte: "Ancienne", etat: "repondue", sources: [source("mail", MAIL)], creeAt: new Date("2026-10-01T10:00:00Z") },
    { utilisateurId: uid, texte: "Récente", etat: "repondue", sources: [source("document", AUTRE), source("mail", MAIL)], creeAt: new Date("2026-11-01T10:00:00Z") },
    { utilisateurId: uid, texte: "Autre mail", etat: "repondue", sources: [source("mail", AUTRE)] },
    { utilisateurId: uid, texte: "Document du même id", etat: "repondue", sources: [source("document", MAIL)] },
    { utilisateurId: uid, texte: "Sans réponse", etat: "erreur", sources: [source("mail", MAIL)] },
  ]);
  expect((await questionsCitant("mail", MAIL)).map((q) => q.texte)).toEqual(["Récente", "Ancienne"]);
  expect((await questionsCitant("mail", MAIL, 1)).map((q) => q.texte)).toEqual(["Récente"]);
  expect(await questionsCitant("mail", "aaaaaaaa-0000-4000-8000-0000000000ff")).toEqual([]);
});
