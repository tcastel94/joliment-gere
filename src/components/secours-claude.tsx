// Réglage « secours Claude automatique » : case à cocher propre à chaque utilisateur, décochée par défaut.
"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { basculerSecoursAutoAction } from "@/app/(app)/reglages/actions";

export function SecoursClaude({ actifInitial }: { actifInitial: boolean }) {
  const [actif, setActif] = useState(actifInitial);
  const [, demarrer] = useTransition();

  function changer(valeur: boolean) {
    setActif(valeur);
    demarrer(async () => {
      try {
        await basculerSecoursAutoAction(valeur);
        toast.success("Réglage enregistré");
      } catch {
        setActif(!valeur);
        toast.error("Le réglage n'a pas pu être enregistré. Réessayez.");
      }
    });
  }

  return (
    <div className="flex items-start gap-3">
      <input
        id="secours-auto"
        type="checkbox"
        checked={actif}
        onChange={(e) => changer(e.target.checked)}
        className="mt-1 size-6 shrink-0 accent-primary"
      />
      <label htmlFor="secours-auto" className="flex min-h-11 cursor-pointer flex-col gap-1 text-base">
        <span>Autoriser Claude automatiquement quand la réponse locale n&apos;est pas possible</span>
        <span className="text-sm text-muted-foreground">Les extraits concernés seront alors envoyés à Anthropic sans vous le demander.</span>
      </label>
    </div>
  );
}
