// Gabarit des pages protégées : session obligatoire, puis navigation (latérale sur PC, en bas sur téléphone).
//
// CONVENTION DE SÉCURITÉ : ce gabarit ne protège ni les actions serveur ni la navigation côté client.
// Chaque page protégée ET chaque action serveur doit appeler elle-même `exigerSession()`.
import { Navigation } from "@/components/navigation";
import { exigerSession } from "@/lib/auth/cookie";

export default async function GabaritApp({ children }: Readonly<{ children: React.ReactNode }>) {
  await exigerSession();
  return (
    <div className="min-h-screen lg:flex">
      <Navigation />
      {/* Sur téléphone, le bas de page laisse la place de la barre de navigation fixe. */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 pb-28 lg:px-8 lg:py-10">{children}</main>
    </div>
  );
}
