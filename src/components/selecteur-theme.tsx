// Choix du thème (clair, sombre, comme l'appareil) : trois cartes avec aperçu, en groupe de vrais boutons radio (natifs, transparents et posés sur toute la carte).
// Le choix est enregistré pour l'utilisateur connecté et appliqué tout de suite à la page (classe .dark, data-theme).
"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { modifierTheme } from "@/app/(app)/reglages/actions";
import { cn } from "@/lib/utils";

type Theme = "clair" | "sombre" | "systeme";

// `fond` : arrière-plan de l'aperçu ; `bloc` : couleur du bloc de contenu dessiné dedans.
const CHOIX: { valeur: Theme; libelle: string; fond: string; bloc: string }[] = [
  { valeur: "clair", libelle: "Clair", fond: "#f4f6fa", bloc: "#ffffff" },
  { valeur: "sombre", libelle: "Sombre", fond: "#0e141d", bloc: "#161e2a" },
  { valeur: "systeme", libelle: "Comme l'appareil", fond: "linear-gradient(90deg,#f4f6fa 50%,#0e141d 50%)", bloc: "#4A9EFF" },
];

/** Applique le thème à <html> sans attendre le rechargement (même logique que le gabarit racine). */
function appliquer(theme: Theme): void {
  const html = document.documentElement;
  html.classList.toggle("dark", theme === "sombre");
  html.dataset.theme = theme;
}

export function SelecteurTheme({ themeInitial }: { themeInitial: Theme }) {
  const router = useRouter();
  const [theme, setTheme] = useState<Theme>(themeInitial);
  const [, demarrer] = useTransition();

  function choisir(nouveau: Theme) {
    if (nouveau === theme) return;
    const avant = theme;
    setTheme(nouveau);
    demarrer(async () => {
      try {
        await modifierTheme(nouveau);
        appliquer(nouveau);
        toast.success("Thème enregistré");
        router.refresh();
      } catch {
        setTheme(avant);
        toast.error("Le thème n'a pas pu être enregistré. Réessayez.");
      }
    });
  }

  return (
    <div role="radiogroup" aria-label="Thème" className="grid grid-cols-1 gap-3 min-[560px]:grid-cols-3">
      {CHOIX.map(({ valeur, libelle, fond, bloc }) => {
        const coche = theme === valeur;
        return (
          // Vrai bouton radio natif (transparent, sur toute la carte) dans l'étiquette : flèches, Tab unique et cochage au clavier gérés par le navigateur.
          <label
            key={valeur}
            className={cn(
              "relative flex min-h-11 cursor-pointer flex-col gap-3 rounded-[18px] border-2 p-3 text-left text-foreground transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
              coche ? "border-primary bg-douce" : "border-border bg-transparent hover:bg-douce",
            )}
          >
            <input type="radio" name="theme" value={valeur} checked={coche} onChange={() => choisir(valeur)} className="absolute inset-0 z-10 size-full cursor-pointer opacity-0" />
            <span aria-hidden="true" className="flex h-[70px] flex-col gap-1.5 rounded-xl p-2.5" style={{ background: fond }}>
              <span className="h-2 w-1/2 rounded bg-primary" />
              <span className="flex-1 rounded-lg opacity-85" style={{ background: bloc }} />
            </span>
            <span className="text-[15px] font-bold">{libelle}</span>
          </label>
        );
      })}
    </div>
  );
}
