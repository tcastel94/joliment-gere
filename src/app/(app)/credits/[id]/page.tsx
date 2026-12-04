// Page d'une fiche de crédit (spec Bloc 2 §10 et §11) : /credits/<id>, ou /credits/<id>?modifier=1 pour le
// formulaire prérempli (« Modifier » ; enregistrer recalcule l'échéancier et remet la fiche « à valider »).
// Contenu : état de la fiche (« à valider » avec le bouton « Valider la fiche », ou « validée ») ; écart entre
// l'échéancier calculé et le point de repère saisi (capital restant dû lu chez la banque à une date) ; capital restant
// dû du mois en cours, intérêts et assurance payés (échéances jusqu'au mois en cours compris) et restants ; la fiche ;
// l'échéancier par année, repliable (l'année en cours ouverte), en vrais tableaux qui défilent horizontalement sur
// téléphone ; « Rattacher les prélèvements » (choix d'un groupe de sorties de même libellé et de même montant).
// Chaque chiffre vient de l'échéancier enregistré (calculé par le code) ; les montants s'écrivent avec `formaterEuros`.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { asc } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Bouton } from "@/components/jg/bouton";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Carte } from "@/components/jg/carte";
import { EntetePage } from "@/components/jg/entete-page";
import { Etiquette } from "@/components/jg/etiquette";
import { LienRetour } from "@/components/jg/lien-retour";
import { exigerSession } from "@/lib/auth/cookie";
import { instantDuJour } from "@/lib/comptes/libelle";
import { ecartAuRepere, formaterTaux, restantDuAuMois, totauxEcheancier, type Echeance } from "@/lib/credits/echeancier";
import { eurosPourSaisie } from "@/lib/credits/saisie";
import { groupesDeSorties, lireCredit, type FicheLue } from "@/lib/credits/service";
import { db } from "@/lib/db";
import { bien, categorie } from "@/lib/db/schema";
import { formaterDateParis, ZONE_PARIS } from "@/lib/dates";
import { formaterEuros } from "@/lib/montants";
import { FormulaireCredit, type ValeursCredit } from "../formulaire-credit";
import { BoutonValider, FormulaireRattachement } from "./formulaires";

type Parametres = { modifier?: string | string[] };

/** "2025-11" → "novembre 2025" (ou "Novembre 2025" avec `majuscule`). */
function nomDuMois(mois: string, majuscule = false): string {
  const [a, m] = mois.split("-").map(Number);
  const texte = format(new Date(a!, m! - 1, 1), "LLLL yyyy", { locale: fr });
  return majuscule ? texte.charAt(0).toUpperCase() + texte.slice(1) : texte;
}

/** Valeurs du formulaire préremplies avec la fiche. */
function valeursDe(f: FicheLue): ValeursCredit {
  return {
    libelle: f.libelle,
    banque: f.banque,
    bienId: f.bienId ?? "",
    capital: eurosPourSaisie(f.capitalCentimes),
    taux: formaterTaux(f.tauxPcm),
    dureeMois: String(f.dureeMois),
    debut: f.debut,
    differeType: f.differeType,
    differeMois: String(f.differeMois),
    mensualite: eurosPourSaisie(f.mensualiteCentimes),
    assurance: eurosPourSaisie(f.assuranceCentimes),
    repereCrd: f.repere ? eurosPourSaisie(f.repere.centimes) : "",
    repereJour: f.repere?.jour ?? "",
  };
}

/**
 * Phrases de l'écart au point de repère : la phrase de l'écart et, si le repère est dans l'échéancier, la précision
 * « Comparaison faite après l'échéance de <mois année>. » ; null s'il n'y a pas de repère.
 */
function phraseEcart(f: FicheLue, echeances: Echeance[]): { phrase: string; precision: string | null } | null {
  if (!f.repere) return null;
  const mois = f.repere.jour.slice(0, 7);
  const ecart = ecartAuRepere(echeances, { centimes: f.repere.centimes, mois });
  if (ecart === null) return { phrase: "Le point de repère est en dehors de l'échéancier.", precision: null };
  const precision = `Comparaison faite après l'échéance de ${nomDuMois(mois)}.`;
  if (ecart === 0) return { phrase: "L'échéancier calculé correspond au capital restant dû indiqué par la banque.", precision };
  return {
    phrase: `L'échéancier calculé diffère de ${formaterEuros(Math.abs(ecart))} du capital restant dû indiqué par la banque au ${formaterDateParis(instantDuJour(f.repere.jour))}.`,
    precision,
  };
}

/** Période d'un groupe de prélèvements : « en mars 2024 », ou « de février 2024 à mars 2024 » (mois de Paris). */
function periode(premier: Date, dernier: Date): string {
  const debut = format(new TZDate(premier, ZONE_PARIS), "yyyy-MM");
  const fin = format(new TZDate(dernier, ZONE_PARIS), "yyyy-MM");
  return debut === fin ? `en ${nomDuMois(debut)}` : `de ${nomDuMois(debut)} à ${nomDuMois(fin)}`;
}

function texteDiffere(f: FicheLue): string {
  if (f.differeType === "aucun") return "Aucun";
  const mois = `${f.differeMois} mois`;
  return f.differeType === "partiel" ? `${mois}, partiel (intérêts seuls)` : `${mois}, total (intérêts ajoutés au capital)`;
}

export default async function PageCredit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Parametres> }) {
  await exigerSession();
  const { id } = await params;
  const lu = await lireCredit(id);
  if (!lu) notFound();
  const { fiche: f, echeances, operationsRattachees } = lu;
  const modifier = (await searchParams).modifier === "1";
  const biens = await db.select({ id: bien.id, nom: bien.nom }).from(bien).orderBy(asc(bien.nom));

  if (modifier) {
    return (
      <div className="flex flex-col gap-5 sm:gap-[26px]">
        <div className="jg-entree flex flex-col gap-2">
          <LienRetour href={`/credits/${f.id}`}>Retour à la fiche</LienRetour>
          <EntetePage titre="Modifier la fiche" sousTitre={f.libelle} actions={<BoutonTheme />} />
        </div>
        <Carte delai={60}>
          <FormulaireCredit creditId={f.id} initiales={valeursDe(f)} biens={biens} />
        </Carte>
      </div>
    );
  }

  const [groupes, categories] = await Promise.all([
    groupesDeSorties(),
    db.select({ id: categorie.id, nom: categorie.nom }).from(categorie).orderBy(asc(categorie.nom)),
  ]);
  const moisCourant = format(new TZDate(new Date(), ZONE_PARIS), "yyyy-MM");
  const anneeCourante = moisCourant.slice(0, 4);
  const totaux = totauxEcheancier(echeances, moisCourant);
  const ecart = phraseEcart(f, echeances);
  const parAnnee = new Map<string, Echeance[]>();
  for (const e of echeances) {
    const annee = e.mois.slice(0, 4);
    const liste = parAnnee.get(annee);
    if (liste) liste.push(e);
    else parAnnee.set(annee, [e]);
  }
  const lignesFiche: [string, string][] = [
    ["Capital emprunté", formaterEuros(f.capitalCentimes)],
    ["Taux annuel", `${formaterTaux(f.tauxPcm)} %`],
    ["Durée", f.dureeMois % 12 === 0 ? `${f.dureeMois} mois (${f.dureeMois / 12} ans)` : `${f.dureeMois} mois`],
    ["Première échéance", nomDuMois(f.debut, true)],
    ["Différé", texteDiffere(f)],
    ["Mensualité hors assurance", formaterEuros(f.mensualiteCentimes)],
    ["Assurance par mois", formaterEuros(f.assuranceCentimes)],
    ["Point de repère", f.repere ? `${formaterEuros(f.repere.centimes)} au ${formaterDateParis(instantDuJour(f.repere.jour))}` : "Aucun"],
  ];

  return (
    <div className="flex flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree flex flex-col gap-2">
        <LienRetour href="/credits">Retour aux crédits</LienRetour>
        <EntetePage
          titre={f.libelle}
          sousTitre={[f.banque, f.bien ?? "Aucun bien"].filter((t) => t !== "").join(" · ")}
          actions={
            <>
              <Bouton variante="secondaire" asChild>
                <Link href={`/credits/${f.id}?modifier=1`}>Modifier</Link>
              </Bouton>
              <BoutonTheme />
            </>
          }
        />
      </div>

      <Carte variante="douce" delai={40} className="gap-3">
        <p data-testid="etat-fiche" className="flex flex-wrap items-center gap-2.5 text-[15px] font-bold">
          {f.etat === "valide" ? <Etiquette ton="ok" taille="moyenne">Fiche validée</Etiquette> : <Etiquette ton="attention" taille="moyenne">Fiche à valider</Etiquette>}
        </p>
        {f.etat === "a_valider" ? (
          <>
            <p className="text-[15px]">
              Vérifiez les chiffres avec le document de la banque, puis validez. Tant que la fiche n&apos;est pas validée, son échéancier n&apos;entre
              dans aucun chiffre de l&apos;écran Comptes.
            </p>
            <BoutonValider creditId={f.id} />
          </>
        ) : null}
        {ecart ? (
          <div className="flex flex-col gap-0.5">
            <p data-testid="ecart-repere" className="text-[15px]">
              {ecart.phrase}
            </p>
            {ecart.precision ? (
              <p data-testid="ecart-precision" className="text-[13px] text-muted-foreground">
                {ecart.precision}
              </p>
            ) : null}
          </div>
        ) : null}
      </Carte>

      <ul className="grid grid-cols-1 gap-3 min-[560px]:grid-cols-3 sm:gap-4">
        <li className="jg-entree flex flex-col gap-1.5 rounded-[22px] bg-vedette p-5 text-white shadow-vedette">
          <span className="text-[13px] font-bold">Capital restant dû</span>
          <span data-testid="chiffre-restant-du" className="text-[28px] leading-tight font-extrabold tracking-[-0.02em] tabular-nums">
            {formaterEuros(restantDuAuMois(echeances, moisCourant, f.capitalCentimes))}
          </span>
          <span className="text-[13px]">En {nomDuMois(moisCourant)}</span>
        </li>
        <Tuile libelle="Intérêts" payes={totaux.interetsPayesCentimes} restants={totaux.interetsRestantsCentimes} testid="chiffre-interets" />
        <Tuile libelle="Assurance" payes={totaux.assurancePayeeCentimes} restants={totaux.assuranceRestanteCentimes} testid="chiffre-assurance" />
      </ul>

      <Carte titre="La fiche" delai={120}>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 min-[560px]:grid-cols-2">
          {lignesFiche.map(([terme, valeur]) => (
            <div key={terme} className="flex flex-col gap-0.5">
              <dt className="text-[13px] font-bold text-muted-foreground">{terme}</dt>
              <dd className="text-[15px] font-bold tabular-nums">{valeur}</dd>
            </div>
          ))}
        </dl>
      </Carte>

      <Carte titre="Échéancier" delai={160} className="gap-2">
        <p className="text-[13px] text-muted-foreground">Calculé par l&apos;appli à partir de la fiche. L&apos;assurance s&apos;ajoute à la mensualité.</p>
        {[...parAnnee.entries()].map(([annee, lignes]) => (
          <details key={annee} open={annee === anneeCourante} data-testid="annee-echeancier" className="group border-b border-border last:border-b-0">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-2 text-[15px] font-extrabold outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50">
              <span>{annee}</span>
              <span className="text-[13px] font-semibold text-muted-foreground">
                {lignes.length} {lignes.length > 1 ? "échéances" : "échéance"}
              </span>
            </summary>
            <div className="-mx-6 overflow-x-auto px-6 pb-3">
              <table className="w-full border-collapse text-[15px] whitespace-nowrap">
                <caption className="sr-only">Échéances de {annee}</caption>
                <thead>
                  <tr className="border-b border-border text-[13px] text-muted-foreground">
                    <th scope="col" className="sticky left-0 z-10 bg-card py-2 pr-4 text-left font-bold">
                      Mois
                    </th>
                    <th scope="col" className="py-2 pl-4 text-right font-bold">
                      Capital
                    </th>
                    <th scope="col" className="py-2 pl-4 text-right font-bold">
                      Intérêts
                    </th>
                    <th scope="col" className="py-2 pl-4 text-right font-bold">
                      Assurance
                    </th>
                    <th scope="col" className="py-2 pl-4 text-right font-bold">
                      Restant dû
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((e) => (
                    <tr
                      key={e.mois}
                      data-testid="echeance"
                      data-mois={e.mois}
                      aria-current={e.mois === moisCourant ? "date" : undefined}
                      className="border-b border-border last:border-b-0 aria-[current=date]:font-extrabold"
                    >
                      <th scope="row" className="sticky left-0 z-10 bg-card py-2 pr-4 text-left font-bold">
                        {nomDuMois(e.mois, true)}
                      </th>
                      <td className="py-2 pl-4 text-right tabular-nums">{formaterEuros(e.capitalCentimes)}</td>
                      <td className="py-2 pl-4 text-right tabular-nums">{formaterEuros(e.interetsCentimes)}</td>
                      <td className="py-2 pl-4 text-right tabular-nums">{formaterEuros(e.assuranceCentimes)}</td>
                      <td className="py-2 pl-4 text-right tabular-nums">{formaterEuros(e.restantDuCentimes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </Carte>

      <Carte titre="Rattacher les prélèvements" delai={200}>
        <p className="text-[15px]">
          Choisissez les prélèvements de cette mensualité dans vos comptes : l&apos;écran Comptes affichera alors, pour chacun, la part de capital,
          d&apos;intérêts et d&apos;assurance. Les prochains seront rattachés tout seuls.
        </p>
        <p data-testid="prelevements-rattaches" className="text-[13px] text-muted-foreground">
          {operationsRattachees === 0
            ? "Aucun prélèvement rattaché à ce crédit."
            : `${operationsRattachees.toLocaleString("fr-FR")} ${operationsRattachees > 1 ? "prélèvements rattachés" : "prélèvement rattaché"} à ce crédit.`}
        </p>
        {groupes.length === 0 ? (
          <p className="text-[15px] text-muted-foreground">Aucun prélèvement à rattacher.</p>
        ) : (
          <FormulaireRattachement
            creditId={f.id}
            categories={categories}
            groupes={groupes.map((g) => ({
              valeur: `${g.montantCentimes}:${g.libelleNormalise}`,
              texte: `${g.exemple} · ${formaterEuros(g.montantCentimes)} · ${g.nombre.toLocaleString("fr-FR")} ${g.nombre > 1 ? "prélèvements" : "prélèvement"} · ${periode(g.premier, g.dernier)}`,
            }))}
          />
        )}
      </Carte>
    </div>
  );
}

function Tuile({ libelle, payes, restants, testid }: { libelle: string; payes: number; restants: number; testid: string }) {
  return (
    <li data-testid={testid} className="jg-entree flex flex-col gap-1.5 rounded-[22px] bg-card p-5 text-card-foreground shadow-carte" style={{ animationDelay: "80ms" }}>
      <span className="text-[13px] font-bold text-muted-foreground">{libelle}</span>
      <span className="text-[15px]">
        Déjà payé : <span className="font-extrabold tabular-nums">{formaterEuros(payes)}</span>
      </span>
      <span className="text-[15px]">
        Reste à payer : <span className="font-extrabold tabular-nums">{formaterEuros(restants)}</span>
      </span>
    </li>
  );
}
