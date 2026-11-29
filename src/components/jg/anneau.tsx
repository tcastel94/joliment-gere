// Anneau de progression (client) : se trace à l'affichage. Props : valeur (0..1), libelle (lu par les lecteurs d'écran), ton.
"use client";
import { cn } from "@/lib/utils";

const RAYON = 50;
const CIRCONFERENCE = 2 * Math.PI * RAYON;

export function Anneau({ valeur, libelle, ton = "accent" }: { valeur: number; libelle: string; ton?: "accent" | "vert" | "orange" }) {
  const v = Math.min(1, Math.max(0, Number.isFinite(valeur) ? valeur : 0));
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label={libelle} className="size-28">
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
  );
}
