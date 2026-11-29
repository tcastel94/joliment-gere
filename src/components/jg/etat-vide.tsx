// État vide : message amical quand il n'y a rien à montrer (onglets « À vérifier » et « Écartés » vides, aucun document).
// Props : titre, texte? (précision discrète), illustration? (élément décoratif), className? (marges propres à l'écran).
import { cn } from "@/lib/utils";

export function EtatVide({
  titre,
  texte,
  illustration,
  className,
}: {
  titre: string;
  texte?: string;
  illustration?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-3 px-4 py-10 text-center", className)}>
      {illustration ? <div aria-hidden="true" className="text-lien [&_svg]:size-12">{illustration}</div> : null}
      <p className="text-[17px] font-bold">{titre}</p>
      {texte ? <p className="max-w-md text-muted-foreground">{texte}</p> : null}
    </div>
  );
}
