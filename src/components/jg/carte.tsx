// Carte de la direction A : surface arrondie avec ombre douce, titre optionnel, apparition montante décalée.
// Props : titre?, variante ("normale" | "douce" | "pointillee"), delai? (ms, décale l'apparition), className?, children.
import { cn } from "@/lib/utils";

export function Carte({
  titre,
  variante = "normale",
  delai,
  className,
  children,
}: {
  titre?: string;
  variante?: "normale" | "douce" | "pointillee";
  delai?: number;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        "jg-entree flex flex-col gap-4 rounded-3xl p-6",
        variante === "normale" && "bg-card text-card-foreground shadow-carte",
        variante === "douce" && "bg-douce text-foreground",
        variante === "pointillee" && "border-[1.5px] border-dashed border-border",
        className,
      )}
      style={delai ? { animationDelay: `${delai}ms` } : undefined}
    >
      {titre ? <h2 className="text-lg font-bold">{titre}</h2> : null}
      {children}
    </section>
  );
}
