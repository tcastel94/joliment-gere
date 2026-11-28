// Accueil : salutation et, tant qu'il n'y a rien à faire, un message rassurant.
import { exigerSession } from "@/lib/auth/cookie";

export default async function PageAccueil() {
  const { utilisateur } = await exigerSession();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Bonjour {utilisateur.nomAffiche}</h1>
      <p className="rounded-xl border bg-card p-6 text-lg text-card-foreground">
        Rien à faire pour l&apos;instant. Tout est joliment géré.
      </p>
    </div>
  );
}
