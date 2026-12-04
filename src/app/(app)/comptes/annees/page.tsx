// Écran « Année par année » (spec Bloc 2 §10, livraison 2a), ouvert depuis le lien de l'écran Comptes : pour la vue
// choisie (Tout le foyer, La maison, Le locatif), les années côte à côte, de la première opération à l'année en cours.
// Tout l'état est dans l'adresse, rendue côté serveur :
//   /comptes/annees?vue=foyer|maison|locatif&mesure=resultat|entrees|sorties
// (défaut : tout le foyer, résultat ; une valeur invalide revient au défaut, jamais une erreur).
// Contenu : onglets de vue ; tableau des totaux (entrées, sorties, résultat, écart avec l'année d'avant, « — » quand il
// n'a pas de sens) ; lignes des années incomplètes (« 2024 incomplet : il manque … », et pour l'année en cours
// « 2026 en cours : il manque … » si un compte manque sur ses mois écoulés) ; tableau par catégorie (entrées puis
// sorties) ; tableau mois par mois, avec un sélecteur résultat / entrées / sorties. L'en-tête de chaque année porte
// « en cours » (année en cours) ou « incomplet » (un compte n'est pas couvert). Sur téléphone, les tableaux défilent
// horizontalement, la première colonne restant visible. Chaque chiffre vient du SQL (`comparaisonAnnuelle`) ; les
// montants s'écrivent avec `formaterEuros` / `montantSigne`. Rien n'est journalisé.
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Carte } from "@/components/jg/carte";
import { EntetePage } from "@/components/jg/entete-page";
import { EtatVide } from "@/components/jg/etat-vide";
import { LienRetour } from "@/components/jg/lien-retour";
import { Onglets } from "@/components/jg/onglets";
import { exigerSession } from "@/lib/auth/cookie";
import { lireVue, montantSigne, VUES, type TypeVue } from "@/lib/comptes/affichage";
import { comparaisonAnnuelle, type ChiffresPeriode, type Comparaison } from "@/lib/comptes/comparaison";
import { formaterEuros } from "@/lib/montants";
import { cn } from "@/lib/utils";

const NOMS_MOIS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

/** Chiffre affiché dans le tableau mois par mois. */
type Mesure = "resultat" | "entrees" | "sorties";
const MESURES: { id: Mesure; libelle: string; titre: string; valeur: (c: ChiffresPeriode) => string }[] = [
  { id: "resultat", libelle: "Résultat", titre: "Résultat de chaque mois, par année", valeur: (c) => montantSigne(c.resultatCentimes) },
  { id: "entrees", libelle: "Entrées", titre: "Entrées de chaque mois, par année", valeur: (c) => formaterEuros(c.entreesCentimes) },
  { id: "sorties", libelle: "Sorties", titre: "Sorties de chaque mois, par année", valeur: (c) => formaterEuros(c.sortiesCentimes) },
];

type Parametres = { vue?: string | string[]; mesure?: string | string[] };

/** Adresse de l'écran (valeurs par défaut omises). */
function adresse(vue: TypeVue, mesure: Mesure): string {
  const q = new URLSearchParams();
  if (vue !== "foyer") q.set("vue", vue);
  if (mesure !== "resultat") q.set("mesure", mesure);
  const texte = q.toString();
  return texte ? `/comptes/annees?${texte}` : "/comptes/annees";
}

export default async function PageAnnees({ searchParams }: { searchParams: Promise<Parametres> }) {
  await exigerSession();
  const p = await searchParams;
  const vue = lireVue(p.vue);
  const mesure = MESURES.find((m) => m.id === p.mesure) ?? MESURES[0]!;
  const c = await comparaisonAnnuelle({ type: vue });
  const courante = c.annees[c.annees.length - 1]!;
  const vide = c.annees.length === 1 && c.parCategorie.length === 0;
  // Années dont un compte manque : années passées trouées, et année en cours si un compte manque sur ses mois écoulés.
  const trouees = c.annees.filter((a) => (c.incompletes[a]?.length ?? 0) > 0);

  return (
    <div className="flex min-w-0 flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree flex flex-col gap-2">
        <LienRetour href={vue === "foyer" ? "/comptes" : `/comptes?vue=${vue}`}>Retour aux comptes</LienRetour>
        <EntetePage titre="Année par année" sousTitre="Ce qui entre et ce qui sort, d'une année à l'autre." actions={<BoutonTheme />} />
      </div>

      <Onglets
        libelle="Vues des comptes"
        actif={vue}
        onglets={VUES.map((v) => ({ id: v.id, libelle: v.libelle, href: adresse(v.id, mesure.id) }))}
      />

      {vide ? (
        <Carte>
          <EtatVide titre="Pas encore d'historique." texte="Les années apparaîtront ici dès que des opérations seront enregistrées." />
        </Carte>
      ) : (
        <>
          <Carte titre="Totaux par année" delai={60} className="gap-3">
            <Tableau testid="tableau-totaux" legende="Totaux par année" annees={c.annees} incompletes={c.incompletes} premiere="Total">
              <tbody>
                {(
                  [
                    ["Entrées", (a: number) => formaterEuros(c.totaux[a]!.entreesCentimes)],
                    ["Sorties", (a: number) => formaterEuros(c.totaux[a]!.sortiesCentimes)],
                    ["Résultat", (a: number) => montantSigne(c.totaux[a]!.resultatCentimes)],
                    [
                      "Écart avec l'année d'avant",
                      (a: number) => {
                        const e = c.totaux[a]!.ecartResultatCentimes;
                        return e === null ? "—" : montantSigne(e);
                      },
                    ],
                  ] as const
                ).map(([libelle, valeur]) => (
                  <Ligne key={libelle} libelle={libelle} annees={c.annees} valeur={valeur} forte={libelle === "Résultat"} />
                ))}
              </tbody>
            </Tableau>
            {trouees.length > 0 ? (
              <ul data-testid="annees-incompletes" className="flex flex-col gap-1.5 rounded-2xl bg-douce px-4 py-3 text-sm">
                {trouees.map((a) => (
                  <li key={a} className="flex items-start gap-2.5">
                    <span aria-hidden="true" className="mt-1.5 size-2.5 flex-none rounded-full bg-orange" />
                    <span>
                      {a} {a === courante ? "en cours" : "incomplet"} : il manque {c.incompletes[a]!.join(", ")}.
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-[13px] text-muted-foreground">
              L&apos;écart n&apos;est donné qu&apos;entre deux années complètes.
            </p>
          </Carte>

          <Carte titre="Par catégorie" delai={120} className="gap-3">
            {c.parCategorie.length === 0 ? (
              <EtatVide titre="Aucune opération dans cette vue." className="py-4" />
            ) : (
              <Tableau testid="tableau-categories" legende="Montants par catégorie et par année" annees={c.annees} incompletes={c.incompletes} premiere="Catégorie">
                {(["entree", "sortie"] as const).map((sens) => {
                  const lignes = c.parCategorie.filter((l) => l.sens === sens);
                  if (lignes.length === 0) return null;
                  return (
                    <tbody key={sens} data-testid={sens === "entree" ? "categories-entrees" : "categories-sorties"}>
                      <tr>
                        <th
                          scope="rowgroup"
                          colSpan={c.annees.length + 1}
                          className="sticky left-0 bg-card pt-4 pb-1 text-left text-[13px] font-bold text-muted-foreground"
                        >
                          {sens === "entree" ? "Entrées" : "Sorties"}
                        </th>
                      </tr>
                      {/* Clé par position : deux lignes peuvent porter le même nom (catégorie homonyme d'une ligne spéciale). */}
                      {lignes.map((l, n) => (
                        <Ligne key={n} libelle={l.nom} annees={c.annees} valeur={(a) => formaterEuros(l.parAnnee[a] ?? 0)} />
                      ))}
                    </tbody>
                  );
                })}
              </Tableau>
            )}
          </Carte>

          <Carte titre="Mois par mois" delai={180} className="gap-3">
            <Onglets
              libelle="Chiffre affiché par mois"
              actif={mesure.id}
              defilement={false}
              onglets={MESURES.map((m) => ({ id: m.id, libelle: m.libelle, href: adresse(vue, m.id) }))}
            />
            <Tableau testid="tableau-mois" legende={mesure.titre} annees={c.annees} incompletes={c.incompletes} premiere="Mois">
              <tbody>
                {c.parMois.map((m) => (
                  <Ligne key={m.mois} libelle={NOMS_MOIS[m.mois - 1]!} annees={c.annees} valeur={(a) => mesure.valeur(m.parAnnee[a]!)} />
                ))}
              </tbody>
            </Tableau>
          </Carte>
        </>
      )}
    </div>
  );
}

/**
 * Tableau à une colonne par année, défilant horizontalement si la place manque (la première colonne reste visible).
 * `children` : un ou plusieurs `<tbody>` de lignes (`Ligne`). L'en-tête de chaque année porte sa marque.
 */
function Tableau({
  testid,
  legende,
  annees,
  incompletes,
  premiere,
  children,
}: {
  testid: string;
  legende: string;
  annees: number[];
  incompletes: Comparaison["incompletes"];
  premiere: string;
  children: React.ReactNode;
}) {
  const courante = annees[annees.length - 1]!;
  return (
    <div className="-mx-6 overflow-x-auto px-6">
      <table data-testid={testid} className="w-full border-collapse text-[15px] whitespace-nowrap">
        <caption className="sr-only">{legende}</caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="sticky left-0 z-10 bg-card py-2 pr-4 text-left text-[13px] font-bold text-muted-foreground">
              {premiere}
            </th>
            {annees.map((a) => {
              const marque = a === courante ? "en cours" : a in incompletes ? "incomplet" : null;
              return (
                <th key={a} scope="col" data-annee={a} className="py-2 pl-4 text-right align-bottom">
                  <span className="block text-[15px] font-extrabold tabular-nums">{a}</span>
                  {marque ? (
                    <span className="flex items-center justify-end gap-1.5 text-xs font-semibold text-muted-foreground">
                      {marque === "incomplet" ? <span aria-hidden="true" className="size-2 rounded-full bg-orange" /> : null}
                      {marque}
                    </span>
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        {children}
      </table>
    </div>
  );
}

/** Une ligne : libellé (en-tête de ligne, collé à gauche) puis un montant par année, aligné à droite. */
function Ligne({ libelle, annees, valeur, forte = false }: { libelle: string; annees: number[]; valeur: (annee: number) => string; forte?: boolean }) {
  return (
    <tr data-testid="ligne" className="border-b border-border last:border-b-0">
      <th
        scope="row"
        // Sur téléphone, le libellé passe à la ligne pour laisser la place aux montants.
        className={cn("sticky left-0 z-10 bg-card py-2.5 pr-4 text-left max-sm:min-w-28 max-sm:whitespace-normal", forte ? "font-extrabold" : "font-bold")}>
        {libelle}
      </th>
      {annees.map((a) => (
        <td key={a} data-annee={a} className={cn("py-2.5 pl-4 text-right tabular-nums", forte && "font-extrabold")}>
          {valeur(a)}
        </td>
      ))}
    </tr>
  );
}
