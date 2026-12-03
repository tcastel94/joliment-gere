// Point d'état : pastille ronde de 9 px (vert = ok, orange = attention, gris = inactif), pulsation optionnelle.
// Purement décoratif : l'état doit aussi être écrit à côté en toutes lettres.
import { cn } from "@/lib/utils";

export function PointEtat({ etat, pulse }: { etat: "ok" | "attention" | "inactif"; pulse?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-etat={etat}
      className={cn(
        "inline-block size-[9px] flex-none rounded-full",
        etat === "ok" && "bg-vert",
        etat === "attention" && "bg-orange",
        etat === "inactif" && "bg-muted-foreground/60",
        pulse && "jg-pulse",
      )}
    />
  );
}
