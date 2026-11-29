// Étiquette : mention colorée courte (statut d'un document, d'un mail). Prop : ton ("neutre" | "ok" | "attention"), children.
import { cn } from "@/lib/utils";

export function Etiquette({ ton = "neutre", children }: { ton?: "neutre" | "ok" | "attention"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold",
        ton === "neutre" && "bg-douce text-muted-foreground",
        ton === "ok" && "bg-vert/15 text-foreground",
        ton === "attention" && "bg-orange/20 text-foreground",
      )}
    >
      {children}
    </span>
  );
}
