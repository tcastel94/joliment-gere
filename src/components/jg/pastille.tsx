// Pastille : carré arrondi 38 px qui porte une icône (lucide). Props : icone (élément), ton ("douce" | "accent").
import { cn } from "@/lib/utils";

export function Pastille({ icone, ton = "douce" }: { icone: React.ReactNode; ton?: "douce" | "accent" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-[38px] flex-none items-center justify-center rounded-[12px] [&_svg]:size-[18px]",
        ton === "douce" ? "bg-douce text-lien" : "bg-primary text-primary-foreground",
      )}
    >
      {icone}
    </span>
  );
}
