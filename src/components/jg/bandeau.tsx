// Bandeau « vedette » : grand bloc en dégradé bleu, texte blanc.
// Props : children, delai? (ms, décale l'apparition montante), className? (ajustements d'espacement par écran).
import { cn } from "@/lib/utils";

export function Bandeau({ children, delai, className }: { children: React.ReactNode; delai?: number; className?: string }) {
  return (
    <section
      className={cn("jg-entree flex flex-col gap-4 rounded-[28px] bg-vedette p-7 text-white shadow-vedette", className)}
      style={delai ? { animationDelay: `${delai}ms` } : undefined}
    >
      {children}
    </section>
  );
}
