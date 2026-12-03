// Avatar d'initiale : carré arrondi avec la première lettre d'un nom (expéditeur d'un mail), décoratif (le nom est écrit à
// côté). La couleur pastel est tirée du nom (toujours la même pour un même expéditeur) ; ton « neutre » pour les mails
// écartés. Texte bleu nuit sur pastel (≥ 7:1) dans les deux thèmes, comme la maquette.
// Props : nom, ton? ("couleur" par défaut | "neutre"), taille? ("moyenne" 42 px par défaut | "grande" 52 px).
import { initiale } from "@/lib/mails/expediteur";
import { cn } from "@/lib/utils";

const PASTELS = ["bg-[#bcd9ff]", "bg-[#ffd9a8]", "bg-[#c8f0d8]", "bg-[#e3d4ff]"] as const;

/** Indice de couleur stable pour un nom (petite empreinte, pas de hasard). */
function teinte(nom: string): number {
  let h = 0;
  for (const c of nom.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) % 9973;
  return h % PASTELS.length;
}

export function Initiale({ nom, ton = "couleur", taille = "moyenne" }: { nom: string; ton?: "couleur" | "neutre"; taille?: "moyenne" | "grande" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex flex-none items-center justify-center font-extrabold",
        taille === "grande" ? "size-[52px] rounded-[18px] text-xl" : "size-[42px] rounded-[14px] text-base",
        ton === "neutre" ? "bg-border text-muted-foreground" : cn(PASTELS[teinte(nom)], "text-[#08182e]"),
      )}
    >
      {initiale(nom)}
    </span>
  );
}
