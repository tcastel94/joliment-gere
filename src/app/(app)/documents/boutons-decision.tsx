// Boutons d'une décision de tri (client) : placés dans le <form> serveur de DecisionMail, ils lisent l'état d'envoi du
// formulaire (useFormStatus) et se désactivent pendant l'envoi, ce qui empêche un double envoi. Sans JavaScript, ce sont
// de simples boutons d'envoi : le formulaire fonctionne quand même.
"use client";
import { useFormStatus } from "react-dom";
import { Bouton } from "@/components/jg/bouton";
import { cn } from "@/lib/utils";

export type BoutonDecision = { decision: "foyer" | "ecarte"; libelle: string; variante: "primaire" | "secondaire" | "lien" };

const STYLE_BOUTON = {
  primaire: "font-extrabold",
  secondaire: "border-border bg-transparent font-bold",
  lien: "border-border bg-transparent font-extrabold text-lien hover:text-lien",
} as const;

export function BoutonsDecision({ boutons, carte }: { boutons: BoutonDecision[]; carte: boolean }) {
  const { pending } = useFormStatus();
  return (
    <div className={cn("flex gap-2", carte && "flex-col")} aria-busy={pending || undefined}>
      {boutons.map((b) => (
        <Bouton
          key={b.decision}
          type="submit"
          name="decision"
          value={b.decision}
          disabled={pending}
          variante={b.variante === "primaire" ? "primaire" : "secondaire"}
          className={cn("rounded-[14px] px-[18px] text-sm", carte ? "h-[46px] w-full text-[15px]" : "h-11", STYLE_BOUTON[b.variante])}
        >
          {b.libelle}
        </Bouton>
      ))}
    </div>
  );
}
