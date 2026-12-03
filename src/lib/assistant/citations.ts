// Questions du foyer dont la réponse cite une source donnée (carte « Cité dans une réponse » de la page d'un mail).
// Requête SQL seule : `question.sources` (jsonb) contient la source { type, id } ; seules les questions répondues comptent.
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { question } from "@/lib/db/schema";

export type QuestionCitante = { id: string; texte: string; poseeLe: Date };

/** Questions répondues citant ce mail ou ce document, de la plus récente à la plus ancienne (au plus `limite`). */
export async function questionsCitant(type: "mail" | "document", id: string, limite = 3): Promise<QuestionCitante[]> {
  const motif = JSON.stringify([{ type, id }]);
  return db
    .select({ id: question.id, texte: question.texte, poseeLe: question.creeAt })
    .from(question)
    .where(and(eq(question.etat, "repondue"), sql`${question.sources} @> ${motif}::jsonb`))
    .orderBy(desc(question.creeAt), desc(question.id))
    .limit(limite);
}
