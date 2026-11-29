// Onglets : liens (navigation par URL) présentés en tablist. Props : onglets {id, libelle, nombre?, href}[], actif (id).
import Link from "next/link";
import { cn } from "@/lib/utils";

export type OngletDef = { id: string; libelle: string; nombre?: number; href: string };

export function Onglets({ onglets, actif }: { onglets: OngletDef[]; actif: string }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-2">
      {onglets.map((o) => (
        <Link
          key={o.id}
          href={o.href}
          role="tab"
          aria-selected={o.id === actif}
          className={cn(
            "inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold",
            o.id === actif ? "bg-douce text-lien" : "text-muted-foreground hover:bg-douce",
          )}
        >
          {o.libelle}
          {o.nombre !== undefined ? <span className="tabular-nums opacity-80">{o.nombre.toLocaleString("fr-FR")}</span> : null}
        </Link>
      ))}
    </div>
  );
}
