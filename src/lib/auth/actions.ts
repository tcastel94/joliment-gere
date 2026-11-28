"use server";
// Actions serveur d'authentification : connexion (formulaire), déconnexion de cet appareil, déconnexion partout.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { decrireAppareil } from "./appareil";
import { DUREE_SESSION_MS } from "./constantes";
import { effacerCookieSession, exigerSession, lireJetonSession, poserCookieSession } from "./cookie";
import { revoquerSession, revoquerToutesSessions } from "./sessions";
import { tenterConnexion } from "./verrouillage";

export type EtatConnexion = { erreur: string | null };

export async function actionConnexion(_precedent: EtatConnexion, donnees: FormData): Promise<EtatConnexion> {
  const email = String(donnees.get("email") ?? "");
  const mdp = String(donnees.get("mdp") ?? "");
  const appareil = decrireAppareil((await headers()).get("user-agent"));
  const r = await tenterConnexion(email, mdp, appareil);
  if (!r.ok) {
    return {
      erreur: r.raison === "verrouille" ? "Trop de tentatives. Réessayez dans 15 minutes." : "Identifiants incorrects",
    };
  }
  // La session vient d'être créée pour 30 jours : le cookie vit aussi longtemps.
  await poserCookieSession(r.jeton, new Date(Date.now() + DUREE_SESSION_MS));
  redirect("/");
}

export async function actionDeconnexion(): Promise<void> {
  const jeton = await lireJetonSession();
  if (jeton) await revoquerSession(jeton);
  await effacerCookieSession();
  redirect("/connexion");
}

export async function actionDeconnexionPartout(): Promise<void> {
  const { utilisateur } = await exigerSession();
  await revoquerToutesSessions(utilisateur.id);
  await effacerCookieSession();
  redirect("/connexion");
}
