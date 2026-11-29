// Bouton de thème (client) : bascule clair ↔ sombre et enregistre le choix via l'action existante `modifierTheme`.
// Depuis « systeme », on passe à l'opposé du thème actuellement affiché. La classe est appliquée tout de suite, sans rechargement.
"use client";
import { Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { modifierTheme } from "@/app/(app)/reglages/actions";
import { Bouton } from "@/components/jg/bouton";

/** Vrai si le thème actuellement affiché est sombre (classe .dark, ou appareil en mode « systeme »). */
function estSombre(): boolean {
  const html = document.documentElement;
  if (html.dataset.theme === "systeme") return window.matchMedia("(prefers-color-scheme: dark)").matches;
  return html.classList.contains("dark");
}

export function BoutonTheme() {
  const router = useRouter();
  const [sombre, setSombre] = useState(false);
  const [, demarrer] = useTransition();

  // Après l'hydratation, l'icône reflète le thème réellement affiché (le serveur ne le sait pas pour « systeme »).
  useEffect(() => setSombre(estSombre()), []);

  function basculer() {
    const versSombre = !estSombre();
    demarrer(async () => {
      try {
        await modifierTheme(versSombre ? "sombre" : "clair");
        const html = document.documentElement;
        html.classList.toggle("dark", versSombre);
        html.dataset.theme = versSombre ? "sombre" : "clair";
        setSombre(versSombre);
        router.refresh();
      } catch {
        toast.error("Le thème n'a pas pu être enregistré. Réessayez.");
      }
    });
  }

  const affichageSombre = sombre;
  return (
    <Bouton variante="secondaire" size="icon" className="size-11 min-w-11 px-0" onClick={basculer} aria-label={affichageSombre ? "Passer en thème clair" : "Passer en thème sombre"}>
      {affichageSombre ? <Sun /> : <Moon />}
    </Bouton>
  );
}
