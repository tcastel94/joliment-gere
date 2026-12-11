// Contenu de l'écran « Classé par l'IA », sans accès à la base : la page lui passe les données. Les groupes arrivent
// déjà triés (les moins sûrs d'abord, puis les plus fournis) ; les 50 premiers sont montrés, une phrase annonce les
// suivants. Pour chaque groupe : un libellé d'exemple, le nombre d'opérations et la période, le total, la certitude de
// l'IA en clair (« Sûr », « Assez sûr », « Peu sûr ») et le formulaire de relecture, prérempli avec son choix.
// En tête, s'il y a des groupes « sûrs », un bouton les valide tous d'un geste. Rien à relire : « Tout est relu. ».
import { Carte } from "@/components/jg/carte";
import { EtatVide } from "@/components/jg/etat-vide";
import { Etiquette } from "@/components/jg/etiquette";
import { montantSigne } from "@/lib/comptes/affichage";
import type { Confiance, GroupeClasseParIa } from "@/lib/comptes/classement-ia";
import { textePeriode } from "../a-classer/liste";
import { FormulaireRelecture, FormulaireValiderSurs, type Choix } from "./formulaires";

/** Nombre de groupes montrés à la fois ; les suivants apparaissent quand les premiers sont relus. */
export const GROUPES_AFFICHES = 50;

/** Certitude de l'IA, dite simplement, et ton de l'étiquette. */
export const CERTITUDES: Record<Confiance, { libelle: string; ton: "ok" | "info" | "attention" }> = {
  haute: { libelle: "Sûr", ton: "ok" },
  moyenne: { libelle: "Assez sûr", ton: "info" },
  basse: { libelle: "Peu sûr", ton: "attention" },
};

export function ListeClasseParIa({ groupes, categories, biens }: { groupes: GroupeClasseParIa[]; categories: Choix[]; biens: Choix[] }) {
  if (groupes.length === 0) {
    return (
      <Carte>
        <EtatVide titre="Tout est relu." texte="Ce que l'appli classera toute seule dans les prochains relevés viendra ici." />
      </Carte>
    );
  }
  const surs = groupes.filter((g) => g.confiance === "haute").length;
  const affiches = groupes.slice(0, GROUPES_AFFICHES);
  const suivants = groupes.length - affiches.length;
  return (
    <>
      {surs > 0 ? (
        <Carte variante="douce" className="gap-3">
          <p className="text-[15px]">
            {surs === 1 ? "1 groupe est marqué « Sûr »." : `${surs.toLocaleString("fr-FR")} groupes sont marqués « Sûr ».`} Vous pouvez les valider
            d&apos;un geste, puis regarder les autres un par un.
          </p>
          <FormulaireValiderSurs nombre={surs} />
        </Carte>
      ) : null}

      <Carte titre="Groupes à relire, les moins sûrs d'abord" delai={60} className="gap-3">
        <p className="text-sm text-muted-foreground">
          Ces opérations comptent déjà dans vos totaux. Valider un groupe garde ce classement pour les prochains relevés ; changer la catégorie ou
          le bien corrige toutes ses opérations.
        </p>
        <ul className="flex flex-col gap-2.5">
          {affiches.map((g) => (
            <li key={g.regleId} data-testid="groupe-ia" className="flex flex-col gap-3 rounded-2xl bg-douce px-4 py-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span data-testid="libelle-groupe-ia" className="text-[15px] font-bold break-words">
                    {g.exemple}
                  </span>
                  <span className="text-[13px] text-muted-foreground">{textePeriode(g.nombre, g.premier, g.dernier)}</span>
                </span>
                <span className="flex items-center gap-2.5">
                  <Etiquette ton={CERTITUDES[g.confiance].ton}>{CERTITUDES[g.confiance].libelle}</Etiquette>
                  <span className="text-[15px] font-extrabold whitespace-nowrap tabular-nums">{montantSigne(g.totalCentimes)}</span>
                </span>
              </div>
              <FormulaireRelecture regleId={g.regleId} categorieId={g.categorieId} bienId={g.bienId} categories={categories} biens={biens} />
            </li>
          ))}
        </ul>
        {suivants > 0 ? (
          <p data-testid="groupes-ia-suivants" className="text-sm text-muted-foreground">
            {suivants === 1
              ? "Le groupe suivant apparaîtra au fur et à mesure."
              : `Les ${suivants.toLocaleString("fr-FR")} groupes suivants apparaîtront au fur et à mesure.`}
          </p>
        ) : null}
      </Carte>
    </>
  );
}
