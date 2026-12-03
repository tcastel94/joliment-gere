// Onglets : liens (navigation par URL, rendus côté serveur) présentés en tablist, dans un rail doux (maquette `Documents`).
// L'onglet actif est une pastille blanche (carte) avec ombre ; un nombre facultatif s'affiche dans une petite bulle, orange
// quand il demande une action (`attention`). Sur téléphone, les onglets se partagent la largeur (chacun au moins la
// largeur de son libellé, qui ne se coupe jamais), la bulle passe sous le libellé s'il manque de place et, sous 400 px,
// le texte et les marges rétrécissent : jamais de défilement horizontal, même à 360 px.
// Props : libelle (nom du tablist), onglets {id, libelle, nombre?, attention?, href}[], actif (id), defilement? (false :
// la page garde sa position au changement d'onglet, pour des onglets placés plus bas que le haut de l'écran).
import Link from "next/link";
import { cn } from "@/lib/utils";

export type OngletDef = { id: string; libelle: string; nombre?: number; attention?: boolean; href: string };

export function Onglets({
  libelle,
  onglets,
  actif,
  defilement = true,
}: {
  libelle: string;
  onglets: OngletDef[];
  actif: string;
  defilement?: boolean;
}) {
  return (
    <div role="tablist" aria-label={libelle} className="flex w-full gap-1.5 rounded-[18px] bg-douce p-1.5 max-[400px]:gap-1 max-[400px]:p-1 sm:w-auto sm:self-start">
      {onglets.map((o) => {
        const choisi = o.id === actif;
        return (
          <Link
            key={o.id}
            href={o.href}
            scroll={defilement}
            role="tab"
            aria-selected={choisi}
            className={cn(
              "inline-flex min-h-11 flex-auto flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-[14px] px-2.5 py-1 text-sm font-bold transition-[color,background-color] outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50 max-[400px]:gap-x-1.5 max-[400px]:px-2 max-[400px]:text-[13px] sm:flex-none sm:px-[18px] sm:text-[15px]",
              choisi ? "bg-card text-foreground shadow-carte" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="whitespace-nowrap">{o.libelle}</span>
            {o.nombre !== undefined ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-extrabold tabular-nums",
                  // Texte brun foncé sur l'orange (≈ 9:1), comme la maquette.
                  o.attention ? "bg-orange text-[#2b1a00]" : "bg-border text-muted-foreground",
                )}
              >
                {o.nombre.toLocaleString("fr-FR")}
              </span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
