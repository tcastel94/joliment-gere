// Interrupteur (client) : vrai <button role="switch">. Props : coche, onBasculer(nouvelleValeur), libelleId (id du texte qui le nomme).
"use client";
import { cn } from "@/lib/utils";

export function Interrupteur({ coche, onBasculer, libelleId }: { coche: boolean; onBasculer: (valeur: boolean) => void; libelleId: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={coche}
      aria-labelledby={libelleId}
      onClick={() => onBasculer(!coche)}
      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className={cn("flex h-7 w-12 items-center rounded-full p-0.5 transition-colors", coche ? "bg-primary" : "bg-muted-foreground/40")}>
        <span className={cn("size-6 rounded-full bg-white shadow transition-transform", coche && "translate-x-5")} />
      </span>
    </button>
  );
}
