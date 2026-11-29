// Formulaire de décision sur un mail : un ou deux boutons (un geste) et la case « toujours pour cet expéditeur ».
// Composant serveur : le formulaire appelle directement l'action serveur, il fonctionne même sans JavaScript.
// Deux dispositions (maquettes `Documents` et `Mail`) : « ligne » (listes À vérifier / Écartés : case « toujours » puis
// boutons, sur une rangée qui passe à la ligne sur téléphone) et « carte » (carte « Classement » de la page d'un mail :
// bouton pleine largeur, case dessous).
import { Bouton } from "@/components/jg/bouton";
import { cn } from "@/lib/utils";
import { deciderMailAction } from "./actions";

export type BoutonDecision = { decision: "foyer" | "ecarte"; libelle: string; variante: "primaire" | "secondaire" | "lien" };

const STYLE_BOUTON = {
  primaire: "font-extrabold",
  secondaire: "border-border bg-transparent font-bold",
  lien: "border-border bg-transparent font-extrabold text-lien hover:text-lien",
} as const;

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
      <div className={cn("flex gap-2", carte && "flex-col")}>
        {boutons.map((b) => (
          <Bouton
            key={b.decision}
            type="submit"
            name="decision"
            value={b.decision}
            variante={b.variante === "primaire" ? "primaire" : "secondaire"}
            className={cn("rounded-[14px] px-[18px] text-sm", carte ? "h-[46px] w-full text-[15px]" : "h-11", STYLE_BOUTON[b.variante])}
          >
            {b.libelle}
          </Bouton>
        ))}
      </div>
      {carte ? caseToujours : null}
    </form>
  );
}
