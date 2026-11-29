// Barre de progression horizontale. Prop : valeur (0..1).
export function Barre({ valeur }: { valeur: number }) {
  const v = Math.min(1, Math.max(0, Number.isFinite(valeur) ? valeur : 0));
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} className="h-2 w-full overflow-hidden rounded-full bg-douce">
      <div className="h-full rounded-full bg-primary" style={{ width: `${v * 100}%` }} />
    </div>
  );
}
