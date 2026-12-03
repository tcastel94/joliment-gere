// Gabarit des pages protégées : session obligatoire, puis navigation (latérale sur PC, en bas sur téléphone).
//
// CONVENTION DE SÉCURITÉ : ce gabarit ne protège ni les actions serveur ni la navigation côté client.
// Chaque page protégée ET chaque action serveur doit appeler elle-même `exigerSession()`.
import { Navigation } from "@/components/navigation";
import { exigerSession } from "@/lib/auth/cookie";

export default async function GabaritApp({ children }: Readonly<{ children: React.ReactNode }>) {
  const { utilisateur } = await exigerSession();
  return (
    <div className="min-h-screen bg-background lg:flex">
      <Navigation nomAffiche={utilisateur.nomAffiche} />
      {/* Sur téléphone, le bas de page laisse la place de la barre de navigation fixe. */}
      <main className="w-full max-w-[1180px] flex-1 px-5 pt-6 pb-28 sm:px-[clamp(20px,4vw,56px)] lg:pt-10 lg:pb-16">{children}</main>
    </div>
  );
}
