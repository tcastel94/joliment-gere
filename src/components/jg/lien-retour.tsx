// Lien de retour en haut d'une page de détail (chevron + libellé, couleur de lien), comme « Retour au mail » des maquettes
// `Mail` et `Document`. Lien simple, rendu côté serveur : la destination est fixée par la page (pas d'historique deviné).
// Props : href, children (libellé).
import { ChevronLeft } from "lucide-react";
import Link from "next/link";

export function LienRetour({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg text-[15px] font-bold text-lien outline-hidden hover:underline hover:underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ChevronLeft aria-hidden="true" className="size-[18px]" strokeWidth={2.2} />
      {children}
    </Link>
  );
}
