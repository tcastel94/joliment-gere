// Choix du thème (clair, sombre, comme l'appareil) : enregistre le choix pour l'utilisateur connecté.
"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { modifierTheme } from "@/app/(app)/reglages/actions";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

type Theme = "clair" | "sombre" | "systeme";

const CHOIX: { valeur: Theme; libelle: string }[] = [
  { valeur: "clair", libelle: "Clair" },
  { valeur: "sombre", libelle: "Sombre" },
  { valeur: "systeme", libelle: "Comme l'appareil" },
];

export function SelecteurTheme({ themeInitial }: { themeInitial: Theme }) {
  const [theme, setTheme] = useState<Theme>(themeInitial);
  const [, demarrer] = useTransition();

  function choisir(valeur: string) {
    const nouveau = valeur as Theme;
    setTheme(nouveau);
    demarrer(async () => {
      try {
        await modifierTheme(nouveau);
        toast.success("Thème enregistré");
      } catch {
        setTheme(themeInitial);
        toast.error("Le thème n'a pas pu être enregistré. Réessayez.");
      }
    });
  }

  return (
    <RadioGroup value={theme} onValueChange={choisir} aria-label="Thème" className="gap-1">
      {CHOIX.map(({ valeur, libelle }) => (
        <div key={valeur} className="flex min-h-11 items-center gap-3">
          <RadioGroupItem value={valeur} id={`theme-${valeur}`} className="data-[state=checked]:border-primary data-[state=checked]:bg-primary" />
          <Label htmlFor={`theme-${valeur}`} className="min-h-11 flex-1 cursor-pointer text-base">
            {libelle}
          </Label>
        </div>
      ))}
    </RadioGroup>
  );
}
