// En-tête de page : surtitre discret, grand titre, sous-titre et zone d'actions à droite.
// Props : surtitre?, titre, sousTitre?, actions? (éléments, par exemple le bouton de thème).
export function EntetePage({ surtitre, titre, sousTitre, actions }: { surtitre?: string; titre: string; sousTitre?: string; actions?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {surtitre ? <p className="text-sm font-semibold text-muted-foreground">{surtitre}</p> : null}
        <h1 className="text-3xl font-extrabold tracking-tight">{titre}</h1>
        {sousTitre ? <p className="mt-1 text-muted-foreground">{sousTitre}</p> : null}
      </div>
      {actions ? <div className="flex items-start gap-2.5">{actions}</div> : null}
    </header>
  );
}
