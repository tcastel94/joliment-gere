// Compteur (client) : défile en ~1,2 s, format fr-FR. Au premier affichage il part de 0, ensuite de la valeur précédente.
// Le serveur (et l'absence de JavaScript) affiche la valeur finale ; avant la première image peinte après hydratation,
// useLayoutEffect ramène l'affichage au point de départ sans repasser par la valeur finale. Mouvement réduit : valeur finale directe.
"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { valeurAnimee } from "@/lib/compteur";

const DUREE_MS = 1200;

export function Compteur({ valeur }: { valeur: number }) {
  const [affichee, setAffichee] = useState(valeur);
  const courante = useRef(0); // dernière valeur affichée (point de départ de la prochaine animation)

  useLayoutEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      courante.current = valeur;
      setAffichee(valeur);
      return;
    }
    const depuis = courante.current;
    const debut = performance.now();
    let image = 0;
    setAffichee(depuis);
    const pas = (maintenant: number) => {
      const t = Math.min(1, (maintenant - debut) / DUREE_MS);
      courante.current = valeurAnimee(depuis, valeur, t);
      setAffichee(courante.current);
      if (t < 1) image = requestAnimationFrame(pas);
    };
    image = requestAnimationFrame(pas);
    return () => cancelAnimationFrame(image);
  }, [valeur]);

  return <span className="tabular-nums">{affichee.toLocaleString("fr-FR")}</span>;
}
