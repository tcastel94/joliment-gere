// Formulaire de décision sur un mail : un ou deux boutons (un geste) et la case « toujours pour cet expéditeur ».
// Composant serveur : le formulaire appelle directement l'action serveur, il fonctionne même sans JavaScript ; les boutons
// (BoutonsDecision, client) se désactivent pendant l'envoi pour éviter un double envoi.
// Deux dispositions (maquettes `Documents` et `Mail`) : « ligne » (listes À vérifier / Écartés : case « toujours » puis
// boutons, sur une rangée qui passe à la ligne sur téléphone) et « carte » (carte « Classement » de la page d'un mail :
// bouton pleine largeur, case dessous).
import { cn } from "@/lib/utils";
import { deciderMailAction } from "./actions";
import { BoutonsDecision, type BoutonDecision } from "./boutons-decision";

export type { BoutonDecision };

export function DecisionMail({ mailId, boutons, disposition = "ligne" }: { mailId: string; boutons: BoutonDecision[]; disposition?: "ligne" | "carte" }) {
  const carte = disposition === "carte";
  const caseToujours = (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[13px] text-muted-foreground">
      <input type="checkbox" name="toujours" className="size-[18px] accent-primary" />
      {carte ? (
        "Toujours pour cet expéditeur"
      ) : (
        <>
          toujours<span className="sr-only"> pour cet expéditeur</span>
        </>
      )}
    </label>
  );
  return (
    <form action={deciderMailAction} className={cn("flex gap-x-4 gap-y-1", carte ? "flex-col" : "flex-wrap items-center")}>
      <input type="hidden" name="mailId" value={mailId} />
      {carte ? null : caseToujours}
      <BoutonsDecision boutons={boutons} carte={carte} />
      {carte ? caseToujours : null}
    </form>
  );
}
