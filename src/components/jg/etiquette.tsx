// Étiquette : mention colorée courte (statut d'un document, d'un mail, « Bientôt ici »).
// Props : ton ("neutre" | "info" | "ok" | "attention"), taille ("petite" par défaut | "moyenne"), children.
import { cn } from "@/lib/utils";

export function Etiquette({
  ton = "neutre",
  taille = "petite",
  children,
}: {
  ton?: "neutre" | "info" | "ok" | "attention";
  taille?: "petite" | "moyenne";
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full",
        taille === "petite" ? "px-2.5 py-0.5 text-xs font-bold" : "px-3.5 py-2 text-sm font-medium",
        ton === "neutre" && "bg-douce text-muted-foreground",
        ton === "info" && "bg-douce text-lien",
        ton === "ok" && "bg-vert/15 text-foreground",
        ton === "attention" && "bg-orange/20 text-foreground",
      )}
    >
      {children}
    </span>
  );
}
