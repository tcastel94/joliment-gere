// Formulaires de l'écran « Classé par l'IA » (composants client, `useActionState` comme l'écran « À classer ») :
// - FormulaireRelecture : catégorie et bien préremplis avec le choix de l'IA. Un seul bouton : « Valider » tant que
//   rien n'est changé, « Corriger » dès que la catégorie ou le bien diffère (le geste reste le même, le mot dit ce qui
//   va se passer) ;
// - FormulaireValiderSurs : valide d'un geste tous les groupes marqués « Sûr ».
// Les boutons se désactivent pendant l'envoi (pas de double envoi) ; un échec s'affiche en clair sous le formulaire.
"use client";
import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { Bouton } from "@/components/jg/bouton";
import { relireGroupeIaAction, validerGroupesSursAction } from "../actions";

export type Choix = { id: string; nom: string };

const CLASSE_CHAMP =
  "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-[15px] text-foreground outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50";

function BoutonEnvoi({ libelle, enCours, variante = "secondaire" }: { libelle: string; enCours: string; variante?: "primaire" | "secondaire" }) {
  const { pending } = useFormStatus();
  return (
    <Bouton type="submit" variante={variante} disabled={pending} className="rounded-[14px]">
      {pending ? enCours : libelle}
    </Bouton>
  );
}

/** Relecture d'un groupe classé par l'IA : valider son choix, ou le corriger. */
export function FormulaireRelecture({
  regleId,
  categorieId,
  bienId,
  categories,
  biens,
}: {
  regleId: string;
  categorieId: string;
  bienId: string | null;
  categories: Choix[];
  biens: Choix[];
}) {
  const [erreur, envoyer] = useActionState(relireGroupeIaAction, null);
  const [categorie, choisirCategorie] = useState(categorieId);
  const [bien, choisirBien] = useState(bienId ?? "");
  const change = categorie !== categorieId || bien !== (bienId ?? "");
  return (
    <form action={envoyer} className="grid grid-cols-1 items-end gap-2.5 min-[560px]:grid-cols-[1fr_1fr_auto]">
      <input type="hidden" name="regleId" value={regleId} />
      <label className="flex flex-col gap-1 text-[13px] font-bold">
        Catégorie
        <select name="categorieId" required value={categorie} onChange={(e) => choisirCategorie(e.target.value)} className={CLASSE_CHAMP}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nom}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-bold">
        Bien
        <select name="bienId" value={bien} onChange={(e) => choisirBien(e.target.value)} className={CLASSE_CHAMP}>
          <option value="">Aucun</option>
          {biens.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nom}
            </option>
          ))}
        </select>
      </label>
      <BoutonEnvoi libelle={change ? "Corriger" : "Valider"} enCours="Enregistrement…" />
      {erreur ? (
        <p role="alert" className="text-sm text-destructive min-[560px]:col-span-3">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}

/** Validation d'un geste de tous les groupes « Sûr ». */
export function FormulaireValiderSurs({ nombre }: { nombre: number }) {
  const [erreur, envoyer] = useActionState(validerGroupesSursAction, null);
  return (
    <form action={envoyer} className="flex flex-col items-start gap-2">
      <BoutonEnvoi
        variante="primaire"
        libelle={nombre === 1 ? "Valider le groupe sûr" : `Valider les ${nombre.toLocaleString("fr-FR")} groupes sûrs`}
        enCours="Enregistrement…"
      />
      {erreur ? (
        <p role="alert" className="text-sm text-destructive">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}
