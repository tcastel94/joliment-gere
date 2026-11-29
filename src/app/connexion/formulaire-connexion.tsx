"use client";
// Formulaire de connexion (e-mail, mot de passe) : envoie l'action serveur et affiche son message d'erreur ou de
// verrouillage dans une alerte `role="alert"`. Aucun changement de comportement : seul l'habillage est celui de la direction A.
import { useActionState } from "react";
import { Bouton } from "@/components/jg/bouton";
import { actionConnexion, type EtatConnexion } from "@/lib/auth/actions";

const ETAT_INITIAL: EtatConnexion = { erreur: null };
const CHAMP =
  "h-[54px] w-full rounded-2xl border-[1.5px] border-input bg-card px-[18px] text-base text-foreground outline-hidden focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-ring/40";

export function FormulaireConnexion() {
  const [etat, envoyer, enCours] = useActionState(actionConnexion, ETAT_INITIAL);
  return (
    <form action={envoyer} className="jg-entree flex w-full max-w-[400px] flex-col gap-[22px]">
      <div>
        <h2 className="text-[32px] font-extrabold tracking-[-0.03em]">Bonjour</h2>
        <p className="mt-2 text-base text-muted-foreground">Connectez-vous pour retrouver votre accueil.</p>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="email" className="text-[15px] font-bold">E-mail</label>
        <input id="email" name="email" type="email" required autoComplete="username" className={CHAMP} />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="mdp" className="text-[15px] font-bold">Mot de passe</label>
        <input id="mdp" name="mdp" type="password" required autoComplete="current-password" className={CHAMP} />
      </div>
      {etat.erreur ? (
        <p role="alert" className="rounded-[14px] bg-destructive/12 px-4 py-3 text-sm font-semibold text-destructive">
          {etat.erreur}
        </p>
      ) : null}
      <Bouton type="submit" disabled={enCours} className="h-14 w-full rounded-2xl text-[17px] font-extrabold">
        Se connecter
      </Bouton>
    </form>
  );
}
