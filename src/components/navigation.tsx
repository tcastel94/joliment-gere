// Navigation principale (direction A) : barre latérale sur PC (≥ 1024 px), barre en bas sur téléphone (< 1024 px).
// Une seule des deux est visible à la fois (l'autre est masquée par CSS, donc absente de l'affichage et de l'accessibilité).
// Le nom affiché du compte connecté vient du gabarit serveur (session vérifiée) et arrive en propriété.
// Une entrée est active sur sa page et ses sous-pages ; « Documents » l'est aussi sur la page d'un mail (/mails/<id>),
// qu'on ouvre depuis l'écran Documents ; « Comptes » l'est aussi sur la page des crédits (/credits).
"use client";
import { FileTextIcon, HouseIcon, LandmarkIcon, MessageCircleQuestionIcon, SlidersHorizontalIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ENTREES: { href: string; libelle: string; Icone: typeof HouseIcon; aussi?: string[] }[] = [
  { href: "/", libelle: "Accueil", Icone: HouseIcon },
  { href: "/comptes", libelle: "Comptes", Icone: LandmarkIcon, aussi: ["/credits"] },
  { href: "/questions", libelle: "Questions", Icone: MessageCircleQuestionIcon },
  { href: "/documents", libelle: "Documents", Icone: FileTextIcon, aussi: ["/mails"] },
  { href: "/reglages", libelle: "Réglages", Icone: SlidersHorizontalIcon },
];

/** Vrai si `chemin` est `base` ou l'une de ses sous-pages. */
const sous = (chemin: string, base: string) => chemin === base || chemin.startsWith(base + "/");

function Entrees({ lateral }: { lateral: boolean }) {
  const chemin = usePathname();
  return ENTREES.map(({ href, libelle, Icone, aussi = [] }) => {
    const actif = href === "/" ? chemin === "/" : [href, ...aussi].some((base) => sous(chemin, base));
    return (
      <Link
        key={href}
        href={href}
        aria-current={actif ? "page" : undefined}
        className={cn(
          "flex items-center transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-hidden",
          lateral
            ? "min-h-12 gap-3 rounded-2xl px-3.5 text-[15px] font-bold"
            : "min-h-12 min-w-12 flex-1 flex-col justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-bold",
          actif ? "bg-douce text-lien" : "text-muted-foreground hover:bg-douce/60",
        )}
      >
        <Icone aria-hidden className={lateral ? "size-5" : "size-[22px]"} strokeWidth={1.8} />
        {libelle}
      </Link>
    );
  });
}

export function Navigation({ nomAffiche }: { nomAffiche: string }) {
  return (
    <>
      <nav
        data-testid="nav-laterale"
        aria-label="Navigation principale"
        className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col gap-7 border-r border-border bg-background px-5 py-7 lg:flex"
      >
        <div className="flex items-center gap-3 px-2">
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
            <circle cx="13" cy="17" r="10" fill="#4A9EFF" opacity="0.9" />
            <circle cx="21" cy="17" r="10" fill="#7CB8FF" opacity="0.75" />
          </svg>
          <span className="text-lg font-extrabold tracking-tight">Joliment Géré</span>
        </div>
        <div className="flex flex-col gap-1">
          <Entrees lateral />
        </div>
        <div className="mt-auto flex flex-col gap-1.5 rounded-[18px] bg-douce p-4">
          <span className="text-[13px] font-bold">Connecté en tant que</span>
          <span className="text-[15px] break-words">{nomAffiche}</span>
        </div>
      </nav>
      <nav
        data-testid="nav-bas"
        aria-label="Navigation principale"
        className="fixed inset-x-0 bottom-0 z-10 flex justify-around gap-1 border-t border-border bg-card px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <Entrees lateral={false} />
      </nav>
    </>
  );
}
