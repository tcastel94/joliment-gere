// Détail d'une ligne de l'écran Comptes : les opérations du mois de cette ligne (date, libellé, compte, bien, montant),
// chacune avec son formulaire de reclassement en un geste : trois listes (catégorie ; bien, « Aucun » permis ; crédit :
// « Garder » par défaut, qui ne touche pas au crédit de l'opération, « Aucun » qui le retire, ou un crédit), la case
// « Faire pareil pour les opérations semblables » et « Enregistrer ». Le formulaire appelle l'action serveur par
// `useActionState` (il fonctionne même sans JavaScript) ; le bouton se désactive pendant l'envoi pour éviter un double
// envoi, et un échec s'affiche en clair sous le formulaire.
// Les dates arrivent déjà écrites par la page (une opération datée au mois n'affiche jamais de jour).
"use client";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Bouton } from "@/components/jg/bouton";
import { reclasserOperationAction } from "./actions";

export type OperationDetail = {
  id: string;
  /** « 12/03/2025 », ou « Mars 2025 » pour une opération datée au mois. */
  quand: string;
  libelle: string;
  /** Montant signé déjà écrit (« − 25,00 € »). */
  montant: string;
  compte: string;
  categorieId: string | null;
  bienId: string | null;
  bien: string | null;
  aClasser: boolean;
};

export type Choix = { id: string; nom: string };

/** Valeur de la liste « Crédit » qui retire le crédit de l'opération (même valeur dans `actions.ts`). */
const AUCUN_CREDIT = "aucun";

const CLASSE_LISTE =
  "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-[15px] text-foreground outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50";

function BoutonEnregistrer() {
  const { pending } = useFormStatus();
  return (
    <Bouton type="submit" variante="secondaire" disabled={pending} className="rounded-[14px]">
      {pending ? "Enregistrement…" : "Enregistrer"}
    </Bouton>
  );
}

export function DetailCategorie({
  operations,
  categories,
  biens,
  credits,
}: {
  operations: OperationDetail[];
  categories: Choix[];
  biens: Choix[];
  credits: Choix[];
}) {
  if (operations.length === 0) return <p className="px-1 py-3 text-sm text-muted-foreground">Aucune opération.</p>;
  return (
    <ul className="flex flex-col gap-2.5 py-2">
      {operations.map((o) => (
        <li key={o.id} data-testid="operation" className="flex flex-col gap-3 rounded-2xl bg-douce px-4 py-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[15px] font-bold break-words">{o.libelle}</span>
              <span className="text-[13px] break-words text-muted-foreground">
                {o.quand} · {o.compte}
                {o.bien ? ` · ${o.bien}` : ""}
                {o.aClasser ? " · à classer" : ""}
              </span>
            </span>
            <span className="text-[15px] font-extrabold whitespace-nowrap tabular-nums">{o.montant}</span>
          </div>
          <FormulaireReclassement operation={o} categories={categories} biens={biens} credits={credits} />
        </li>
      ))}
    </ul>
  );
}

/** Formulaire de reclassement d'une opération ; affiche le message de l'action en cas d'échec. */
function FormulaireReclassement({
  operation: o,
  categories,
  biens,
  credits,
}: {
  operation: OperationDetail;
  categories: Choix[];
  biens: Choix[];
  credits: Choix[];
}) {
  const [erreur, envoyer] = useActionState(reclasserOperationAction, null);
  return (
    <form action={envoyer} className="grid grid-cols-1 items-end gap-2.5 min-[560px]:grid-cols-[1fr_1fr_1fr_auto]">
      <input type="hidden" name="operationId" value={o.id} />
      <label className="flex flex-col gap-1 text-[13px] font-bold">
        Catégorie
        <select name="categorieId" required defaultValue={o.categorieId ?? ""} className={CLASSE_LISTE}>
          <option value="" disabled>
            Choisir…
          </option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nom}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-bold">
        Bien
        <select name="bienId" defaultValue={o.bienId ?? ""} className={CLASSE_LISTE}>
          <option value="">Aucun</option>
          {biens.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nom}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-bold">
        Crédit
        <select name="creditId" defaultValue="" className={CLASSE_LISTE}>
          <option value="">Garder</option>
          <option value={AUCUN_CREDIT}>Aucun</option>
          {credits.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nom}
            </option>
          ))}
        </select>
      </label>
      {/* La case précède le bouton sur téléphone ; sur grand écran, elle passe sous la rangée. */}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[13px] text-muted-foreground min-[560px]:order-last min-[560px]:col-span-4">
        <input type="checkbox" name="semblables" className="size-[18px] accent-primary" />
        Faire pareil pour les opérations semblables
      </label>
      <BoutonEnregistrer />
      {erreur ? (
        <p role="alert" className="text-sm text-destructive min-[560px]:order-last min-[560px]:col-span-4">
          {erreur}
        </p>
      ) : null}
    </form>
  );
}
