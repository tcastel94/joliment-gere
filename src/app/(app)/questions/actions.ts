"use server";
// Actions serveur de l'écran « Questions » : poser une question, accepter ou refuser le secours Claude.
// Chacune commence par exigerSession(). Aucune erreur brute n'est journalisée (le texte de la question peut s'y
// trouver comme paramètre lié) : on ne garde qu'une phrase fixe, et l'utilisateur voit un message simple.
import { exigerSession } from "@/lib/auth/cookie";
import { demanderAClaude, ErreurAssistant, poserQuestion, refuserSecours, type ResultatQuestion } from "@/lib/assistant/moteur";
import { obtenirClientClaude } from "@/lib/ia/claude";
import { obtenirClientIa } from "@/lib/ia/ollama";

/** Résultat renvoyé à l'écran : celui du moteur, ou « refus » (secours refusé) ou « erreur » (cas inattendu). */
export type IssueAction = ResultatQuestion | { type: "refus" } | { type: "erreur" };

const ERREUR: IssueAction = { type: "erreur" };

function noterErreur(): void {
  console.error("[questions] erreur inattendue pendant le traitement d'une question");
}

export async function poserQuestionAction(formData: FormData): Promise<IssueAction> {
  const { utilisateur } = await exigerSession();
  const texte = formData.get("question");
  if (typeof texte !== "string" || texte.trim() === "" || texte.length > 1000) return ERREUR;
  try {
    return await poserQuestion(utilisateur.id, texte, { ia: obtenirClientIa(), claude: obtenirClientClaude });
  } catch {
    noterErreur();
    return ERREUR;
  }
}

export async function demanderAClaudeAction(questionId: string): Promise<IssueAction> {
  const { utilisateur } = await exigerSession();
  try {
    return await demanderAClaude(questionId, utilisateur.id, { claude: obtenirClientClaude, ia: obtenirClientIa() });
  } catch (e) {
    // Question déjà traitée (double clic, autre onglet) : message simple, sans détail.
    if (!(e instanceof ErreurAssistant)) noterErreur();
    return ERREUR;
  }
}

export async function refuserSecoursAction(questionId: string): Promise<IssueAction> {
  const { utilisateur } = await exigerSession();
  try {
    await refuserSecours(questionId, utilisateur.id);
    return { type: "refus" };
  } catch (e) {
    if (!(e instanceof ErreurAssistant)) noterErreur();
    return ERREUR;
  }
}
