// Gabarit des pages protégées : exige une session valide (sinon retour à la connexion).
import { exigerSession } from "@/lib/auth/cookie";

export default async function GabaritApp({ children }: Readonly<{ children: React.ReactNode }>) {
  await exigerSession();
  return <>{children}</>;
}
