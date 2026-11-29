// Compteur (client) : défile de 0 à `valeur` en ~1,2 s, format fr-FR ; valeur finale directe si mouvement réduit.
// Le rendu serveur affiche déjà la valeur finale (pas de « 0 » trompeur sans JavaScript).
"use client";
import { useEffect, useState } from "react";

const DUREE_MS = 1200;

export function Compteur({ valeur }: { valeur: number }) {
  const [affichee, setAffichee] = useState(valeur);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setAffichee(valeur);
      return;
    }
    const debut = performance.now();
    let image = 0;
    const pas = (maintenant: number) => {
      const t = Math.min(1, (maintenant - debut) / DUREE_MS);
      setAffichee(Math.round(valeur * (1 - Math.pow(1 - t, 3))));
      if (t < 1) image = requestAnimationFrame(pas);
    };
    image = requestAnimationFrame(pas);
    return () => cancelAnimationFrame(image);
  }, [valeur]);

  return <span className="tabular-nums">{affichee.toLocaleString("fr-FR")}</span>;
}
