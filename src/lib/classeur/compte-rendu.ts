// Texte du compte rendu de l'import du classeur (`jg:import-classeur`), à blanc ou réel : une ligne par année
// (compteurs et totaux), le bilan de l'écriture en base, l'avertissement des relevés d'avant 2024 déjà en base
// (revue finale I-3) et la suite à donner. Fonction pure (le script ne fait que l'afficher) : aucune ligne du classeur,
// aucun libellé, aucun nom de compte ni de fichier.
import type { CompteRenduClasseur } from "@/lib/classeur/import";
import { formaterEuros } from "@/lib/montants";

/** Option du script qui importe malgré des relevés d'avant 2024 déjà en base. */
export const OPTION_MALGRE_RELEVES = "--malgre-releves-avant-2024";

const LIBELLES_MOTIFS: Record<string, string> = {
  previsionnel: "prévisionnel",
  statut_divers: "statut divers",
  total: "total",
  sans_montant: "sans montant",
  date_illisible: "date illisible",
  compte_exclu: "compte exclu",
  compte_a_decider: "compte à décider",
  sans_compte: "sans compte",
  apres_bascule: "après décembre 2023",
};

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/** Lignes du compte rendu, dans l'ordre d'affichage. */
export function lignesCompteRendu(r: CompteRenduClasseur, appliquer: boolean): string[] {
  const lignes = [appliquer ? "Import du classeur terminé." : "Import à blanc : rien n'a été écrit en base."];
  for (const [annee, a] of Object.entries(r.parAnnee)) {
    const ecartees = Object.entries(a.ecartees)
      .map(([motif, n]) => `${LIBELLES_MOTIFS[motif] ?? motif} ${n}`)
      .join(", ");
    lignes.push(
      `${annee === "0" ? "Année illisible" : annee} : ${a.lues} lues, ${a.importees} importées dont ${a.aClasser} à classer` +
        ` ; écartées : ${ecartees || "aucune"} ; entrées ${formaterEuros(a.entreesCentimes)} ; sorties ${formaterEuros(a.sortiesCentimes)}`,
    );
  }
  if (r.application) {
    const { nouvelles, misesAJour, supprimees, conservees, categoriesModifiees, biensModifies } = r.application;
    lignes.push(`Opérations : ${nouvelles} nouvelles, ${misesAJour} mises à jour, ${supprimees} supprimées, ${conservees} conservées.`);
    lignes.push(
      `Référentiel : ${pluriel(categoriesModifiees, "catégorie", "catégories")} dont la nature a été corrigée, ` +
        `${pluriel(biensModifies, "bien", "biens")} dont le type a été corrigé.`,
    );
    if (conservees > 0) {
      lignes.push(
        `Attention : ${conservees} opérations corrigées à la main ne correspondent plus à une ligne du classeur : ` +
          "elles sont conservées et comptent en plus. À vérifier dans l'appli.",
      );
    }
  }
  const { operations, comptes } = r.relevesAvantBascule;
  if (operations > 0) {
    lignes.push(
      `Attention : ${pluriel(operations, "opération", "opérations")} de relevés bancaires ${operations > 1 ? "sont datées" : "est datée"} ` +
        `d'avant 2024, sur ${pluriel(comptes, "compte", "comptes")}. ` +
        (appliquer
          ? `Import fait malgré tout (${OPTION_MALGRE_RELEVES}).`
          : `--appliquer sera refusé : réparez d'abord le rattachement (docs/exploitation.md), ou ajoutez ${OPTION_MALGRE_RELEVES} si ces comptes ne sont pas dans le classeur.`),
    );
  }
  if (!appliquer) {
    lignes.push(
      r.aDecider > 0
        ? `Décisions à prendre : ${r.aDecider}. Complétez le fichier de correspondance (« a_decider »), puis relancez.`
        : "Aucune décision en attente : relancez avec --appliquer pour importer.",
    );
  }
  return lignes;
}
