// Formulaires de l'écran « À classer » (composants client, `useActionState` comme le détail de l'écran Comptes) :
// - FormulaireGroupe : classe d'un geste toutes les opérations d'un groupe (catégorie, bien « Aucun » permis, bouton
//   « Classer »). Le choix « Nouvelle catégorie… » ouvre sur place deux champs : le nom et le type, choisi dans une
//   liste en français courant (les natures de catégorie, jamais leurs codes) ;
// - FormulaireVirement : confirme une paire proposée comme virement entre vos comptes (bouton « Oui »), avec la case
//   « Faire pareil à l'avenir pour ces deux libellés », décochée par défaut ; son aide décrit la règle réellement posée :
//   les prochaines sorties du compte de départ au libellé identique à celui-ci, et les prochaines entrées du compte
//   d'arrivée au libellé identique à celui-là (pas tous les mouvements entre les deux comptes).
// Les boutons se désactivent pendant l'envoi (pas de double envoi) ; un échec s'affiche en clair sous le formulaire.
"use client";
import { useActionState, useId, useState } from "react";
import { useFormStatus } from "react-dom";
import { Bouton } from "@/components/jg/bouton";
import type { NATURES } from "@/lib/db/schema";
import { classerGroupeAction, confirmerVirementAction } from "../actions";

export type Choix = { id: string; nom: string };

/** Valeur de la liste « Catégorie » qui ouvre la création d'une catégorie sur place (même valeur dans `../actions.ts`). */
const NOUVELLE_CATEGORIE = "nouvelle";

/** Natures de catégorie, dans l'ordre de la liste, avec leur nom en français courant. */
const NATURES_EN_CLAIR: { valeur: (typeof NATURES)[number]; libelle: string }[] = [
  { valeur: "vie_courante", libelle: "Vie courante" },
  { valeur: "confort", libelle: "Loisirs et confort" },
  { valeur: "revenu", libelle: "Revenu (salaire, loyer…)" },
  { valeur: "charge", libelle: "Charge d'un bien (copropriété, taxe…)" },
  { valeur: "travaux", libelle: "Travaux" },
  { valeur: "acquisition", libelle: "Achat d'un bien" },
  { valeur: "epargne", libelle: "Épargne" },
  { valeur: "transfert_interne", libelle: "Virement entre vos comptes" },
  { valeur: "regularisation", libelle: "Remboursement ou correction" },
  { valeur: "divers", libelle: "Autre" },
];

const CLASSE_CHAMP =
  "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-[15px] text-foreground outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50";

function BoutonEnvoi({ libelle, enCours }: { libelle: string; enCours: string }) {
  const { pending } = useFormStatus();
  return (
    <Bouton type="submit" variante="secondaire" disabled={pending} className="rounded-[14px]">
      {pending ? enCours : libelle}
    </Bouton>
  );
}

function Erreur({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-sm text-destructive min-[560px]:order-last min-[560px]:col-span-3">
      {message}
    </p>
  ) : null;
}

/** Classement d'un groupe (libellé normalisé + sens) : catégorie existante ou nouvelle, bien éventuel. */
export function FormulaireGroupe({ libelle, sens, categories, biens }: { libelle: string; sens: "entree" | "sortie"; categories: Choix[]; biens: Choix[] }) {
  const [erreur, envoyer] = useActionState(classerGroupeAction, null);
  const [categorieChoisie, choisirCategorie] = useState("");
  const nouvelle = categorieChoisie === NOUVELLE_CATEGORIE;
  return (
    <form action={envoyer} className="grid grid-cols-1 items-end gap-2.5 min-[560px]:grid-cols-[1fr_1fr_auto]">
      <input type="hidden" name="libelle" value={libelle} />
      <input type="hidden" name="sens" value={sens} />
      <label className="flex flex-col gap-1 text-[13px] font-bold">
        Catégorie
        <select name="categorieId" required value={categorieChoisie} onChange={(e) => choisirCategorie(e.target.value)} className={CLASSE_CHAMP}>
          <option value="" disabled>
            Choisir…
          </option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nom}
            </option>
          ))}
          <option value={NOUVELLE_CATEGORIE}>Nouvelle catégorie…</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-bold">
        Bien
        <select name="bienId" defaultValue="" className={CLASSE_CHAMP}>
          <option value="">Aucun</option>
          {biens.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nom}
            </option>
          ))}
        </select>
      </label>
      <BoutonEnvoi libelle="Classer" enCours="Classement…" />
      {nouvelle ? (
        // Sur grand écran, les deux champs de la nouvelle catégorie passent sous la rangée.
        <div className="grid grid-cols-1 gap-2.5 min-[560px]:order-last min-[560px]:col-span-3 min-[560px]:grid-cols-2">
          <label className="flex flex-col gap-1 text-[13px] font-bold">
            Nom de la nouvelle catégorie
            <input name="nouvelleCategorie" required maxLength={60} autoComplete="off" className={CLASSE_CHAMP} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-bold">
            Type
            <select name="nature" required defaultValue="" className={CLASSE_CHAMP}>
              <option value="" disabled>
                Choisir…
              </option>
              {NATURES_EN_CLAIR.map((n) => (
                <option key={n.valeur} value={n.valeur}>
                  {n.libelle}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      <Erreur message={erreur} />
    </form>
  );
}

/**
 * Aide de la case « Faire pareil à l'avenir » : ce que la règle posée fera vraiment (libellé exact et sens, sur chacun
 * des deux comptes ; un autre libellé n'est jamais concerné).
 */
export function aideVirement(compteSortie: string, compteEntree: string): string {
  return (
    `Les prochaines sorties de ${compteSortie} et les prochaines entrées sur ${compteEntree} portant exactement ces ` +
    "mêmes libellés seront classées comme virements entre vos comptes. Les autres libellés ne sont pas concernés."
  );
}

/** Confirmation d'une paire sortie / entrée comme virement entre vos comptes. */
export function FormulaireVirement({
  sortieId,
  entreeId,
  compteSortie,
  compteEntree,
}: {
  sortieId: string;
  entreeId: string;
  /** Libellés des deux comptes (pas leurs numéros), pour décrire la règle posée. */
  compteSortie: string;
  compteEntree: string;
}) {
  const [erreur, envoyer] = useActionState(confirmerVirementAction, null);
  const idAide = useId();
  return (
    <form action={envoyer} className="flex flex-col gap-2.5">
      <input type="hidden" name="sortieId" value={sortieId} />
      <input type="hidden" name="entreeId" value={entreeId} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5 text-[13px] text-muted-foreground">
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" name="toujours" aria-describedby={idAide} className="size-[18px] accent-primary" />
            Faire pareil à l&apos;avenir pour ces deux libellés
          </label>
          <p id={idAide} className="pl-[26px]">
            {aideVirement(compteSortie, compteEntree)}
          </p>
        </div>
        <BoutonEnvoi libelle="Oui" enCours="Enregistrement…" />
      </div>
      {erreur ? (
        <p role="alert" className="text-sm text-destructive">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}
