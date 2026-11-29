// Puce : petite étiquette arrondie neutre (suggestion, filtre). Prop : children.
import { cn } from "@/lib/utils";

export function Puce({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex min-h-8 items-center rounded-full bg-douce px-3.5 text-sm font-semibold text-lien", className)}>
      {children}
    </span>
  );
}
