// Formulaire d'une ligne de mail à trier : un ou deux boutons (un geste) et la case « Toujours pour cet expéditeur ».
// Composant serveur : le formulaire appelle directement l'action serveur, il fonctionne même sans JavaScript.
import { Button } from "@/components/ui/button";
import { deciderMailAction } from "./actions";

export function DecisionMail({ mailId, boutons }: { mailId: string; boutons: { decision: "foyer" | "ecarte"; libelle: string }[] }) {
  return (
    <form action={deciderMailAction} className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input type="hidden" name="mailId" value={mailId} />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="toujours" className="size-5" />
        Toujours pour cet expéditeur
      </label>
      <div className="flex gap-2">
        {boutons.map((b) => (
          <Button key={b.decision} type="submit" name="decision" value={b.decision} variant={b.decision === "foyer" ? "default" : "outline"} className="h-11 px-4 text-base">
            {b.libelle}
          </Button>
        ))}
      </div>
    </form>
  );
}
