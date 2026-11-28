"use client";
// Formulaire de connexion (e-mail, mot de passe) : envoie l'action serveur et affiche son message d'erreur.
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { actionConnexion, type EtatConnexion } from "@/lib/auth/actions";

const ETAT_INITIAL: EtatConnexion = { erreur: null };

export function FormulaireConnexion() {
  const [etat, envoyer, enCours] = useActionState(actionConnexion, ETAT_INITIAL);
  return (
    <form action={envoyer} className="flex w-full max-w-sm flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="email" className="text-base">E-mail</Label>
        <Input id="email" name="email" type="email" required autoComplete="username" className="h-11 text-base" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="mdp" className="text-base">Mot de passe</Label>
        <Input id="mdp" name="mdp" type="password" required autoComplete="current-password" className="h-11 text-base" />
      </div>
      {etat.erreur ? (
        <p role="alert" className="text-destructive">
          {etat.erreur}
        </p>
      ) : null}
      <Button type="submit" disabled={enCours} className="h-11 text-base">
        Se connecter
      </Button>
    </form>
  );
}
