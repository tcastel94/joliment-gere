// Réglage « secours Claude automatique » : interrupteur propre à chaque utilisateur, désactivé par défaut,
// suivi du budget Claude du mois (barre et montants fournis par le serveur, jamais calculés par l'IA).
"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { basculerSecoursAutoAction } from "@/app/(app)/reglages/actions";
import { Interrupteur } from "@/components/jg/interrupteur";

export type BudgetClaude = { depenseDollars: number; plafondDollars: number };

const dollars = (n: number) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })} $`;

export function SecoursClaude({ actifInitial, budget }: { actifInitial: boolean; budget?: BudgetClaude }) {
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

  const part = budget && budget.plafondDollars > 0 ? Math.min(100, Math.round((budget.depenseDollars / budget.plafondDollars) * 100)) : 0;

  return (
    <div className="flex flex-col gap-[18px]">
      <div className="flex items-start gap-4">
        <div className="flex flex-1 flex-col gap-1.5">
          <span id="libelle-secours" className="text-base font-bold">
            Autoriser Claude automatiquement quand la réponse locale n&apos;est pas possible
          </span>
          <span className="text-sm leading-normal text-muted-foreground">
            Les extraits concernés seront alors envoyés à Anthropic sans vous le demander. Désactivé, l&apos;appli vous pose la question à chaque fois.
          </span>
        </div>
        <Interrupteur coche={actif} onBasculer={changer} libelleId="libelle-secours" />
      </div>
      {budget ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-douce px-4 py-3.5 text-sm">
          <span className="font-bold">Budget Claude du mois</span>
          <span className="h-2 min-w-20 flex-1 overflow-hidden rounded-full bg-border" aria-hidden="true">
            <span className="block h-full bg-primary" style={{ width: `${part}%` }} />
          </span>
          <span className="text-muted-foreground">
            {dollars(budget.depenseDollars)} sur {dollars(budget.plafondDollars)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
