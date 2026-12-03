// Barre de progression horizontale, remplie en dégradé d'accent (ou en vert quand c'est fini) ; elle se déroule de gauche à
// droite à l'affichage (classe jg-barre, coupée en mouvement réduit). Props : valeur (0..1), libelle? (nom lu par les
// lecteurs d'écran), ton? ("accent" par défaut | "vert"), className? (hauteur, par défaut 8 px).
import { cn } from "@/lib/utils";

export function Barre({ valeur, libelle, ton = "accent", className }: { valeur: number; libelle?: string; ton?: "accent" | "vert"; className?: string }) {
  const v = Math.min(1, Math.max(0, Number.isFinite(valeur) ? valeur : 0));
  return (
    <div
      role="progressbar"
      aria-label={libelle}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-douce", className)}
    >
      <div
        className={cn("jg-barre h-full rounded-full", ton === "vert" ? "bg-vert" : "bg-linear-to-r from-[#2f7fe0] via-primary to-[#7cb8ff]")}
        style={{ width: `${v * 100}%` }}
      />
    </div>
  );
}
