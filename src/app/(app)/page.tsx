// Accueil (provisoire, restylé par la tâche 7) : salue l'utilisateur connecté et propose la déconnexion.
import { actionDeconnexion } from "@/lib/auth/actions";
import { exigerSession } from "@/lib/auth/cookie";

export default async function PageAccueil() {
  const { utilisateur } = await exigerSession();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
      <h1 className="text-2xl font-semibold">Bonjour {utilisateur.nomAffiche}</h1>
      <form action={actionDeconnexion}>
        <button type="submit" className="rounded border px-4 py-2">
          Se déconnecter
        </button>
      </form>
    </main>
  );
}
