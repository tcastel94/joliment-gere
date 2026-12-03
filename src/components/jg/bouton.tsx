// Bouton de la direction A : re-export stylé de components/ui/button, hauteur ≥ 44 px.
// Props : variante ("primaire" | "secondaire" | "discret"), asChild (pour un lien), + props d'un <button>.
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STYLES = {
  primaire: "bg-primary text-primary-foreground hover:bg-primary/85",
  secondaire: "border-border bg-card text-foreground hover:bg-douce",
  discret: "bg-transparent text-lien hover:bg-douce",
} as const;

export function Bouton({
  variante = "primaire",
  className,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "variant"> & { variante?: keyof typeof STYLES }) {
  return (
    <Button
      variant="ghost"
      className={cn("min-h-11 gap-2 rounded-2xl px-5 text-[15px] font-semibold", STYLES[variante], className)}
      {...props}
    />
  );
}
