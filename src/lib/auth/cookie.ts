// Cookie de session côté serveur (composants serveur, actions, routes) et garde « session obligatoire ».
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { NOM_COOKIE_SESSION, optionsCookieSession } from "./constantes";
import { validerSession } from "./sessions";

export async function lireJetonSession(): Promise<string | undefined> {
  return (await cookies()).get(NOM_COOKIE_SESSION)?.value;
}

/** Pose le cookie ; à appeler depuis une action serveur ou une route (interdit dans un composant serveur). */
export async function poserCookieSession(jeton: string, expireAt: Date): Promise<void> {
  (await cookies()).set(NOM_COOKIE_SESSION, jeton, optionsCookieSession((expireAt.getTime() - Date.now()) / 1000));
}

export async function effacerCookieSession(): Promise<void> {
  (await cookies()).set(NOM_COOKIE_SESSION, "", optionsCookieSession(0));
}

/** Session de la requête en cours, validée une seule fois par rendu (gabarit et page partagent le résultat). */
export const sessionCourante = cache(async () => {
  const jeton = await lireJetonSession();
  return jeton ? validerSession(jeton) : null;
});

/**
 * Vérification qui fait foi (le middleware ne contrôle que la présence du cookie) : sans session valide,
 * passe par /connexion/fin qui efface le cookie puis renvoie vers /connexion.
 */
export async function exigerSession() {
  const s = await sessionCourante();
  if (!s) redirect("/connexion/fin");
  return s;
}
