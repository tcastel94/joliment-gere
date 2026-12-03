// Formulaires de la fiche d'un crédit (composants client, `useActionState` comme les écrans des comptes) :
// - BoutonValider : « Valider la fiche » (un geste) ; la fiche entre alors dans le découpage de l'écran Comptes ;
// - FormulaireRattachement : « Rattacher les prélèvements » : choix d'un groupe de sorties de même libellé et de même
//   montant (les plus nombreux d'abord) et, facultatif, de la catégorie à donner à ceux qui ne sont pas encore classés.
//   Les opérations déjà classées gardent leur catégorie et leur bien ; seul le crédit leur est ajouté, ainsi qu'à la
//   règle des prochaines (pour ce montant). Une catégorie choisie mais non retenue (une règle en décide déjà) est
//   signalée par un message d'information.
// Les boutons se désactivent pendant l'envoi ; un échec s'affiche en clair sous le formulaire.
"use client";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Bouton } from "@/components/jg/bouton";
import { lierMensualitesAction, validerCreditAction } from "../actions";

export type Choix = { id: string; nom: string };
/** Groupe proposé : valeur envoyée (« <montant>:<libellé normalisé> ») et texte de l'option (exemple, montant, nombre, période). */
export type GroupePropose = { valeur: string; texte: string };

const CLASSE_CHAMP =
  "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-[15px] font-normal text-foreground outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50";

function BoutonEnvoi({ libelle, enCours, variante = "primaire" }: { libelle: string; enCours: string; variante?: "primaire" | "secondaire" }) {
  const { pending } = useFormStatus();
  return (
    <Bouton type="submit" variante={variante} disabled={pending}>
      {pending ? enCours : libelle}
    </Bouton>
  );
}

function Erreur({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  ) : null;
}

export function BoutonValider({ creditId }: { creditId: string }) {
  const [erreur, envoyer] = useActionState(validerCreditAction, null);
  return (
    <form action={envoyer} className="flex flex-col gap-2">
      <input type="hidden" name="creditId" value={creditId} />
      <div>
        <BoutonEnvoi libelle="Valider la fiche" enCours="Validation…" />
      </div>
      <Erreur message={erreur} />
    </form>
  );
}

export function FormulaireRattachement({ creditId, groupes, categories }: { creditId: string; groupes: GroupePropose[]; categories: Choix[] }) {
  const [issue, envoyer] = useActionState(lierMensualitesAction, null);
  return (
    <form action={envoyer} className="grid grid-cols-1 items-end gap-3 min-[760px]:grid-cols-[2fr_1fr_auto]">
      <input type="hidden" name="creditId" value={creditId} />
      <label className="flex min-w-0 flex-col gap-1 text-[13px] font-bold">
        Prélèvements
        <select name="groupe" required defaultValue="" className={CLASSE_CHAMP}>
          <option value="" disabled>
            Choisir…
          </option>
          {groupes.map((g) => (
            <option key={g.valeur} value={g.valeur}>
              {g.texte}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-[13px] font-bold">
        Catégorie s&apos;ils ne sont pas classés
        <select name="categorieId" defaultValue="" className={CLASSE_CHAMP}>
          <option value="">Comme les autres de ce groupe</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nom}
            </option>
          ))}
        </select>
      </label>
      <BoutonEnvoi libelle="Rattacher" enCours="Rattachement…" variante="secondaire" />
      <div className="flex flex-col gap-1 min-[760px]:col-span-3">
        <p className="text-[13px] text-muted-foreground">Si le montant du prélèvement change, il faudra le rattacher à nouveau.</p>
        {issue?.erreur ? <Erreur message={issue.texte} /> : null}
        {issue && !issue.erreur ? (
          <p role="status" className="text-sm">
            {issue.texte}
          </p>
        ) : null}
      </div>
    </form>
  );
}
