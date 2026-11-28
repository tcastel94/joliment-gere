// Fin de session invalide ou expirée : efface le cookie puis renvoie vers la page de connexion.
import { redirect } from "next/navigation";
import { effacerCookieSession } from "@/lib/auth/cookie";

export async function GET(): Promise<never> {
  await effacerCookieSession();
  redirect("/connexion");
}
