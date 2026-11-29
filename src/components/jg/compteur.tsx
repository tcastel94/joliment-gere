// Compteur (client) : défile en ~1,2 s, format fr-FR. Au premier affichage il part de 0, ensuite de la valeur précédente.
// Le HTML serveur contient la valeur finale mais reste invisible (classe jg-compteur-attente, largeur conservée) jusqu'à
// l'hydratation : useLayoutEffect ramène alors l'affichage au point de départ et le rend visible avant la première peinture.
// Sans JavaScript ou avec mouvement réduit, le CSS force la visibilité (valeur finale). Lecteurs d'écran : valeur finale
// en texte masqué visuellement, chiffres animés en aria-hidden.
"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { valeurAnimee } from "@/lib/compteur";

const DUREE_MS = 1200;

export function Compteur({ valeur }: { valeur: number }) {
  const [affichee, setAffichee] = useState(valeur);
  const [monte, setMonte] = useState(false);
  const courante = useRef(0); // dernière valeur affichée (point de départ de la prochaine animation)

  useLayoutEffect(() => {
    setMonte(true);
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

  return (
    <span className="tabular-nums">
      <span className="sr-only">{valeur.toLocaleString("fr-FR")}</span>
      <span aria-hidden="true" className={monte ? undefined : "jg-compteur-attente"}>
        {affichee.toLocaleString("fr-FR")}
      </span>
    </span>
  );
}
