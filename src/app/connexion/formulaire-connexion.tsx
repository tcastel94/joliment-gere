"use client";
// Formulaire de connexion (e-mail, mot de passe) : envoie l'action serveur et affiche son message d'erreur.
import { useActionState } from "react";
import { actionConnexion, type EtatConnexion } from "@/lib/auth/actions";

const ETAT_INITIAL: EtatConnexion = { erreur: null };

export function FormulaireConnexion() {
  const [etat, envoyer, enCours] = useActionState(actionConnexion, ETAT_INITIAL);
  return (
    <form action={envoyer} className="flex w-full max-w-sm flex-col gap-3">
      <label className="flex flex-col gap-1">
        E-mail
        <input name="email" type="email" required autoComplete="username" className="rounded border px-3 py-2" />
      </label>
      <label className="flex flex-col gap-1">
        Mot de passe
        <input name="mdp" type="password" required autoComplete="current-password" className="rounded border px-3 py-2" />
      </label>
      {etat.erreur ? (
        <p role="alert" className="text-red-600">
          {etat.erreur}
        </p>
      ) : null}
      <button type="submit" disabled={enCours} className="rounded bg-[#4A9EFF] px-4 py-2 font-medium text-white">
        Se connecter
      </button>
    </form>
  );
}
