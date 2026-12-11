// Contenu de l'écran « À classer » (spec Bloc 2 §9 et §10), sans accès à la base : la page lui passe les données.
// En tête, les virements entre comptes proposés (« 500,00 € sortis de A le 3, entrés sur B le 4 juin 2025 : c'est un
// virement entre vos comptes ? », un seul bouton « Oui ») ; puis les groupes d'opérations de même libellé, du plus
// fourni au moins fourni (les 50 premiers, une phrase annonce les suivants) : exemple de libellé, nombre d'opérations
// et période (« 36 opérations, de janvier 2024 à novembre 2026 »), total, et le formulaire de classement. Les
// opérations au libellé vide forment un groupe « Sans libellé » par sens (classé sans créer de règle).
// Une phrase rappelle que l'IA locale classe seule ce qui reste (amendement du 09/12/2026), sauf les virements proposés.
// Rien à classer ni à confirmer : « Tout est classé. ». Les mois s'écrivent en heure de Paris ; chaque chiffre vient
// du SQL (groupes, propositions) et les montants s'écrivent avec `formaterEuros`.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Carte } from "@/components/jg/carte";
import { EtatVide } from "@/components/jg/etat-vide";
import { montantSigne } from "@/lib/comptes/affichage";
import type { GroupeAClasser } from "@/lib/comptes/regles";
import type { PropositionVirement } from "@/lib/comptes/virements";
import { ZONE_PARIS } from "@/lib/dates";
import { formaterEuros } from "@/lib/montants";
import { FormulaireGroupe, FormulaireVirement, type Choix } from "./formulaires";

/** Nom du groupe des opérations dont le libellé normalisé est vide (libellé fait de chiffres) ; classé sans règle. */
const SANS_LIBELLE = "Sans libellé";

/** Nombre de groupes montrés à la fois ; les suivants apparaissent quand les premiers sont classés. */
export const GROUPES_AFFICHES = 50;

/** « de » devant un mois qui commence par une consonne, « d' » devant avril, août, octobre. */
const de = (mot: string) => (/^[aeiouyàâäéèêëîïôöûü]/i.test(mot) ? `d'${mot}` : `de ${mot}`);
const moisDe = (instant: Date) => format(new TZDate(instant, ZONE_PARIS), "LLLL yyyy", { locale: fr });

/** « 36 opérations, de janvier 2024 à novembre 2026 » ; un seul mois : « 3 opérations, en mars 2025 ». */
export function textePeriode(nombre: number, premier: Date, dernier: Date): string {
  const quantite = `${nombre.toLocaleString("fr-FR")} ${nombre > 1 ? "opérations" : "opération"}`;
  const [debut, fin] = [moisDe(premier), moisDe(dernier)];
  return debut === fin ? `${quantite}, en ${debut}` : `${quantite}, ${de(debut)} à ${fin}`;
}

/** "2025-06-03" → { jour: "3", mois: "juin", annee: "2025" } ; le premier du mois s'écrit « 1er ». */
function partiesDuJour(jour: string) {
  const [a, m, j] = jour.split("-").map(Number) as [number, number, number];
  return { jour: j === 1 ? "1er" : String(j), mois: format(new Date(a, m - 1, 1), "LLLL", { locale: fr }), annee: String(a) };
}

/**
 * « 500,00 € sortis de A le 3, entrés sur B le 4 juin 2025 : c'est un virement entre vos comptes ? » : le mois et
 * l'année ne sont écrits qu'une fois quand les deux jours les partagent.
 */
export function phraseVirement(p: PropositionVirement): string {
  const s = partiesDuJour(p.jourSortie);
  const e = partiesDuJour(p.jourEntree);
  const jourSortie =
    s.annee !== e.annee ? `${s.jour} ${s.mois} ${s.annee}` : s.mois !== e.mois ? `${s.jour} ${s.mois}` : s.jour;
  return (
    `${formaterEuros(p.montantCentimes)} sortis de ${p.compteSortie} le ${jourSortie}, ` +
    `entrés sur ${p.compteEntree} le ${e.jour} ${e.mois} ${e.annee} : c'est un virement entre vos comptes ?`
  );
}

export function ListeAClasser({
  propositions,
  groupes,
  categories,
  biens,
}: {
  propositions: PropositionVirement[];
  groupes: GroupeAClasser[];
  categories: Choix[];
  biens: Choix[];
}) {
  if (propositions.length === 0 && groupes.length === 0) {
    return (
      <Carte>
        <EtatVide titre="Tout est classé." texte="Les opérations des prochains relevés que l'appli ne sait pas classer viendront ici." />
      </Carte>
    );
  }
  const affiches = groupes.slice(0, GROUPES_AFFICHES);
  const suivants = groupes.length - affiches.length;
  return (
    <>
      {propositions.length > 0 ? (
        <Carte titre="Virements entre vos comptes ?" className="gap-3">
          <ul className="flex flex-col gap-2.5">
            {propositions.map((p) => (
              <li key={`${p.sortieId}:${p.entreeId}`} data-testid="virement" className="flex flex-col gap-3 rounded-2xl bg-douce px-4 py-3.5">
                <p className="text-[15px] font-bold break-words">{phraseVirement(p)}</p>
                <FormulaireVirement sortieId={p.sortieId} entreeId={p.entreeId} compteSortie={p.compteSortie} compteEntree={p.compteEntree} />
              </li>
            ))}
          </ul>
        </Carte>
      ) : null}

      {affiches.length > 0 ? (
        <Carte titre="Opérations à classer, par libellé" delai={60} className="gap-3">
          <p className="text-sm text-muted-foreground">
            Classer un groupe classe toutes ses opérations, et les prochaines du même libellé seront classées de la même façon. Ce que vous
            ne classez pas, l&apos;appli le classe toute seule dans les minutes qui suivent, et vous le relisez dans « Classé par l&apos;IA ».
          </p>
          <ul className="flex flex-col gap-2.5">
            {affiches.map((g) => (
              <li key={`${g.sens}:${g.libelleNormalise}`} data-testid="groupe" className="flex flex-col gap-3 rounded-2xl bg-douce px-4 py-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span data-testid="libelle-groupe" className="text-[15px] font-bold break-words">
                      {g.libelleNormalise === "" ? SANS_LIBELLE : g.exemple}
                    </span>
                    <span className="text-[13px] text-muted-foreground">{textePeriode(g.nombre, g.premier, g.dernier)}</span>
                  </span>
                  <span className="text-[15px] font-extrabold whitespace-nowrap tabular-nums">{montantSigne(g.totalCentimes)}</span>
                </div>
                <FormulaireGroupe libelle={g.libelleNormalise} sens={g.sens} categories={categories} biens={biens} />
              </li>
            ))}
          </ul>
          {suivants > 0 ? (
            <p data-testid="groupes-suivants" className="text-sm text-muted-foreground">
              {suivants === 1
                ? "Le groupe suivant apparaîtra au fur et à mesure."
                : `Les ${suivants.toLocaleString("fr-FR")} groupes suivants apparaîtront au fur et à mesure.`}
            </p>
          ) : null}
        </Carte>
      ) : null}
    </>
  );
}
