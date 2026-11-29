// État vide : message amical quand il n'y a rien à montrer. Props : titre, texte, illustration? (élément décoratif).
export function EtatVide({ titre, texte, illustration }: { titre: string; texte: string; illustration?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      {illustration ? <div aria-hidden="true" className="text-lien [&_svg]:size-12">{illustration}</div> : null}
      <p className="text-lg font-bold">{titre}</p>
      <p className="max-w-md text-muted-foreground">{texte}</p>
    </div>
  );
}
