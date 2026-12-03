// Anneau de progression (client) : se trace à l'affichage. Props : valeur (0..1), libelle (lu par les lecteurs d'écran), ton,
// children? (contenu centré, décoratif : le libellé porte déjà l'information), className? (taille, par défaut 112 px).
"use client";
import { cn } from "@/lib/utils";

const RAYON = 50;
const CIRCONFERENCE = 2 * Math.PI * RAYON;

export function Anneau({
  valeur,
  libelle,
  ton = "accent",
  children,
  className,
}: {
  valeur: number;
  libelle: string;
  ton?: "accent" | "vert" | "orange";
  children?: React.ReactNode;
  className?: string;
}) {
  const v = Math.min(1, Math.max(0, Number.isFinite(valeur) ? valeur : 0));
  return (
    <div className={cn("relative size-28 flex-none", className)}>
      <svg viewBox="0 0 120 120" role="img" aria-label={libelle} className="size-full">
        <circle cx="60" cy="60" r={RAYON} fill="none" strokeWidth="12" className="stroke-douce" />
        <circle
          cx="60"
          cy="60"
          r={RAYON}
          fill="none"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${(v * CIRCONFERENCE).toFixed(1)} ${CIRCONFERENCE.toFixed(1)}`}
          transform="rotate(-90 60 60)"
          className={cn("jg-trace", ton === "accent" && "stroke-primary", ton === "vert" && "stroke-vert", ton === "orange" && "stroke-orange")}
        />
      </svg>
      {children ? (
        <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-2xl font-extrabold tracking-tight">
          {children}
        </div>
      ) : null}
    </div>
  );
}
