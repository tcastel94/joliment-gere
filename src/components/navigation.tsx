// Navigation principale : barre latérale sur PC (≥ 1024 px), barre en bas sur téléphone (< 1024 px).
// Une seule des deux est visible à la fois (l'autre est masquée par CSS, donc absente de l'affichage et de l'accessibilité).
"use client";
import { FileTextIcon, HomeIcon, MessageCircleQuestionIcon, SettingsIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ENTREES = [
  { href: "/", libelle: "Accueil", Icone: HomeIcon },
  { href: "/questions", libelle: "Questions", Icone: MessageCircleQuestionIcon },
  { href: "/documents", libelle: "Documents", Icone: FileTextIcon },
  { href: "/reglages", libelle: "Réglages", Icone: SettingsIcon },
] as const;

function Entrees({ lateral }: { lateral: boolean }) {
  const chemin = usePathname();
  return ENTREES.map(({ href, libelle, Icone }) => {
    const actif = href === "/" ? chemin === "/" : chemin.startsWith(href);
    return (
      <Link
        key={href}
        href={href}
        aria-current={actif ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center rounded-lg text-base font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          lateral ? "gap-3 px-3" : "min-w-11 flex-1 flex-col justify-center gap-0.5 px-2 py-1 text-xs",
          actif ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted",
        )}
      >
        <Icone aria-hidden className="size-5" />
        {libelle}
      </Link>
    );
  });
}

export function Navigation() {
  return (
    <>
      <nav
        data-testid="nav-laterale"
        aria-label="Navigation principale"
        className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-1 border-r bg-card p-4 lg:flex"
      >
        <p className="px-3 pb-4 text-lg font-semibold">Joliment Géré</p>
        <Entrees lateral />
      </nav>
      <nav
        data-testid="nav-bas"
        aria-label="Navigation principale"
        className="fixed inset-x-0 bottom-0 z-10 flex gap-1 border-t bg-card px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <Entrees lateral={false} />
      </nav>
    </>
  );
}
