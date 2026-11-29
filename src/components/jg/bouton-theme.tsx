// Bouton de thème (client) : bascule clair ↔ sombre et enregistre le choix via l'action existante `modifierTheme`.
// Depuis « systeme », on passe à l'opposé du thème actuellement affiché. La classe est appliquée tout de suite, sans rechargement.
// Prop : className? (taille ou rayon propres à un écran).
// L'état affiché (icône, libellé) est lu dans le DOM via useSyncExternalStore : correct dès l'hydratation, sans clignotement.
"use client";
import { Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";
import { modifierTheme } from "@/app/(app)/reglages/actions";
import { Bouton } from "@/components/jg/bouton";
import { cn } from "@/lib/utils";

const REQUETE_SOMBRE = "(prefers-color-scheme: dark)";

/** Vrai si le thème actuellement affiché est sombre (classe .dark, ou appareil en mode « systeme »). */
function estSombre(): boolean {
  const html = document.documentElement;
  if (html.dataset.theme === "systeme") return window.matchMedia(REQUETE_SOMBRE).matches;
  return html.classList.contains("dark");
}

/** Prévient React quand la classe ou le thème de <html>, ou le mode de l'appareil, changent. */
function suivre(rappel: () => void): () => void {
  const observateur = new MutationObserver(rappel);
  observateur.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
  const media = window.matchMedia(REQUETE_SOMBRE);
  media.addEventListener("change", rappel);
  return () => {
    observateur.disconnect();
    media.removeEventListener("change", rappel);
  };
}

export function BoutonTheme({ className }: { className?: string } = {}) {
  const router = useRouter();
  const sombre = useSyncExternalStore(suivre, estSombre, () => false);
  const [, demarrer] = useTransition();

  function basculer() {
    const versSombre = !estSombre();
    demarrer(async () => {
      try {
        await modifierTheme(versSombre ? "sombre" : "clair");
        const html = document.documentElement;
        html.classList.toggle("dark", versSombre);
        html.dataset.theme = versSombre ? "sombre" : "clair";
        router.refresh();
      } catch {
        toast.error("Le thème n'a pas pu être enregistré. Réessayez.");
      }
    });
  }

  return (
    <Bouton variante="secondaire" size="icon" className={cn("size-11 min-w-11 px-0", className)} onClick={basculer} aria-label={sombre ? "Passer en thème clair" : "Passer en thème sombre"}>
      {sombre ? <Sun /> : <Moon />}
    </Bouton>
  );
}
