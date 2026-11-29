// Dépôt d'un fichier dans la file d'envoi vers Paperless (table `televersement`). Partagé par le tri des mails (pièces
// jointes), la synchronisation du Drive et le dépôt depuis l'appli ; la tâche « envoi-paperless » du worker vide la file.
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { televersement } from "@/lib/db/schema";

type Origine = "piece_jointe" | "drive" | "depot";
type Executeur = Pick<typeof db, "insert" | "update" | "select">;

/**
 * Dépose un fichier dans la file d'envoi. Upsert sur (origine, origine_id) : un second appel pour la même source
 * ne change rien et renvoie l'id existant. `dateDocument` (date du mail pour une pièce jointe) est transmise à Paperless
 * lors de l'envoi. Renvoie l'id du téléversement.
 */
export async function ajouterTeleversement(
  t: { origine: Origine; origineId: string; nom: string; typeMime: string; contenu: Buffer; creePar?: string; dateDocument?: Date | null },
  tx: Executeur = db,
): Promise<string> {
  const [ligne] = await tx
    .insert(televersement)
    .values({
      origine: t.origine,
      origineId: t.origineId,
      nom: t.nom,
      typeMime: t.typeMime,
      contenu: t.contenu,
      creePar: t.creePar,
      dateDocument: t.dateDocument ?? null,
    })
    .onConflictDoUpdate({
      target: [televersement.origine, televersement.origineId],
      set: { origine: sql`excluded.origine` }, // sans effet : on garde la ligne existante, mais on récupère son id
    })
    .returning({ id: televersement.id });
  return ligne!.id;
}
