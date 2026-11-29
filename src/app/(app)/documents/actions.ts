"use server";
// Action serveur de dépôt d'un document : commence par exigerSession(), puis délègue au contrôle et à la mise en file
// (src/lib/documents/depot.ts). Aucune erreur brute n'est renvoyée ni journalisée (le nom du fichier pourrait y figurer).
import { revalidatePath } from "next/cache";
import { exigerSession } from "@/lib/auth/cookie";
import { deposerDocument, type IssueDepot } from "@/lib/documents/depot";
import { deciderMail } from "@/lib/documents/etat";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function deposerDocumentAction(formData: FormData): Promise<IssueDepot> {
  const { utilisateur } = await exigerSession();
  try {
    return await deposerDocument(formData.get("fichier"), utilisateur.id);
  } catch {
    console.error("[documents] erreur inattendue pendant un dépôt");
    return { ok: false, message: "Le document n'a pas pu être ajouté. Réessayez dans quelques instants." };
  }
}

/**
 * Décision humaine sur un mail : « Garder » / « Écarter » (À vérifier), « Repêcher » (Écartés) ou « Écarter ce mail »
 * (page d'un mail gardé à tort). Utilisée comme action de formulaire : champs `mailId`, `decision` (foyer | ecarte) et
 * `toujours` (case cochée). Le mail disparaît de la liste ; sa page affiche son nouvel état.
 */
export async function deciderMailAction(formData: FormData): Promise<void> {
  const { utilisateur } = await exigerSession();
  const mailId = String(formData.get("mailId") ?? "");
  const decision = formData.get("decision");
  if (!UUID.test(mailId) || (decision !== "foyer" && decision !== "ecarte")) return;
  try {
    await deciderMail(mailId, decision, formData.get("toujours") === "on", utilisateur.id);
  } catch {
    console.error("[documents] erreur inattendue pendant une décision de tri");
  }
  revalidatePath("/documents");
  revalidatePath(`/mails/${mailId}`);
}
