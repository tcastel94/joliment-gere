// Comptes de test e2e (base de test uniquement) et aide `seConnecter`, réutilisée par les autres tests e2e.
import { expect, type Page } from "@playwright/test";

export const COMPTES_TEST = {
  a: { email: "a@exemple.test", nom: "Aline", mdp: "mot-de-passe-test-a" },
  b: { email: "b@exemple.test", nom: "Bruno", mdp: "mot-de-passe-test-b" },
} as const;

/** Compte réservé au test du verrouillage (jamais utilisé pour se connecter ailleurs). */
export const COMPTE_VERROU = { email: "verrou@exemple.test", nom: "Verrou", mdp: "mot-de-passe-test-verrou" } as const;

/** Connecte le compte via le formulaire et attend l'accueil ; `base` permet de viser un autre serveur. */
export async function seConnecter(page: Page, compte: keyof typeof COMPTES_TEST, base = ""): Promise<void> {
  const { email, mdp, nom } = COMPTES_TEST[compte];
  await page.goto(`${base}/connexion`);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Mot de passe").fill(mdp);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: `Bonjour ${nom}` })).toBeVisible();
}
