"use server";
// Action serveur de dépôt d'un document : commence par exigerSession(), puis délègue au contrôle et à la mise en file
// (src/lib/documents/depot.ts). Aucune erreur brute n'est renvoyée ni journalisée (le nom du fichier pourrait y figurer).
import { exigerSession } from "@/lib/auth/cookie";
import { deposerDocument, type IssueDepot } from "@/lib/documents/depot";

export async function deposerDocumentAction(formData: FormData): Promise<IssueDepot> {
  const { utilisateur } = await exigerSession();
  try {
    return await deposerDocument(formData.get("fichier"), utilisateur.id);
  } catch {
    console.error("[documents] erreur inattendue pendant un dépôt");
    return { ok: false, message: "Le document n'a pas pu être ajouté. Réessayez dans quelques instants." };
  }
}
