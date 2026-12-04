// Lecture du grand livre du classeur Excel historique (spec Bloc 2 §5 et §7) : onglet « COMPTES » uniquement.
// Le classeur entier est chargé en mémoire par exceljs (c'est son fonctionnement), mais seul l'objet de la feuille
// « COMPTES » est demandé et lu : aucun autre onglet (« Divers », « Amort. », « RECAP »…) n'est jamais parcouru.
// On cherche la ligne d'en-tête `Année | Mois | Compte | Catégorie | Statut | Montant | Sous-Catégorie | Commentaires`
// (casse, accents et espaces ignorés ; vers la ligne 26 mais sans position figée), puis chaque ligne suivante est soit
// gardée (statut « passé »), soit écartée avec un motif. Les montants du tableur sont des flottants : c'est le seul
// endroit où l'on en lit, et ils sont aussitôt convertis en centimes entiers.
// Les messages d'erreur ne citent jamais une valeur du classeur.
import ExcelJS from "exceljs";

export type LigneClasseur = {
  /** Numéro de la ligne dans le tableur (1 = première ligne). */
  numero: number;
  annee: number;
  /** 1 à 12. */
  mois: number;
  compte: string;
  categorie: string;
  statut: string;
  /** Centimes entiers signés ; jamais null pour une ligne gardée ou une ligne de statut divers. */
  montantCentimes: number | null;
  sousCategorie: string;
  commentaire: string;
};

export type MotifEcart = "previsionnel" | "statut_divers" | "total" | "sans_montant" | "date_illisible";

/** Ligne écartée : son numéro, son année si elle est lisible (pour le compte rendu par année), et le motif. */
export type LigneEcartee = { numero: number; annee: number | null; motif: MotifEcart };

export type GrandLivre = {
  /** Lignes de statut « passé », dans l'ordre du classeur. */
  lignes: LigneClasseur[];
  /** Toutes les lignes écartées, dans l'ordre du classeur. */
  ecartees: LigneEcartee[];
  /** Détail des lignes écartées pour `statut_divers` (aussi présentes dans `ecartees`) : Jeff décide ligne par ligne. */
  diverses: LigneClasseur[];
};

/** Erreur de lecture au message destiné à l'utilisateur (sans aucune donnée du classeur). */
export class ErreurClasseur extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurClasseur";
  }
}

export const NOM_ONGLET = "COMPTES";

/** Colonnes attendues, dans l'ordre, sous forme simplifiée (voir `simplifier`). */
const COLONNES = ["annee", "mois", "compte", "categorie", "statut", "montant", "souscategorie", "commentaires"] as const;

/** Mois français complets, sans accents. */
const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

/** Minuscules, accents et tout ce qui n'est ni lettre ni chiffre retirés : « Sous-Catégorie » → « souscategorie ». */
function simplifier(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

type Valeur = number | string | boolean | Date | null;

/**
 * Valeur lisible d'une cellule : texte, nombre, date, booléen ou null. Une formule vaut son résultat mis en cache ;
 * une formule sans résultat, ou une valeur d'erreur (#DIV/0!…), vaut null.
 */
function valeurDe(v: ExcelJS.CellValue | undefined): Valeur {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean" || v instanceof Date) return v;
  if ("formula" in v || "sharedFormula" in v) {
    const r = (v as ExcelJS.CellFormulaValue).result;
    return r === undefined || (typeof r === "object" && !(r instanceof Date)) ? null : r;
  }
  if ("richText" in v) return v.richText.map((t) => t.text).join("");
  if ("text" in v && typeof v.text === "string") return v.text;
  return null; // erreur (#N/A…) ou type inconnu
}

/** Texte d'une cellule, rogné ; "" si vide. Un nombre devient son écriture décimale. */
function texteDe(v: Valeur): string {
  if (v === null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

/**
 * Montant du tableur (euros, flottant) → centimes entiers. `valeur × 100` est d'abord arrondi au dix-millième pour
 * effacer les artefacts de flottant (1,005 × 100 = 100,4999…), puis arrondi à l'entier le plus proche, à partir de
 * zéro pour les demis. Un texte est lu comme une saisie en euros. Renvoie null si la cellule n'est pas un montant.
 */
export function centimesDuTableur(v: Valeur): number | null {
  let euros: number;
  if (typeof v === "number") euros = v;
  else if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim().replace(/[  \s€]/g, "").replace(",", "."));
    if (!Number.isFinite(n)) return null;
    euros = n;
  } else return null;
  if (!Number.isFinite(euros)) return null;
  const cent = Math.round(euros * 100 * 1e4) / 1e4;
  const arrondi = Math.sign(cent) * Math.round(Math.abs(cent));
  if (!Number.isSafeInteger(arrondi)) return null;
  return arrondi === 0 ? 0 : arrondi; // jamais -0
}

/** Année : entier de 2000 à 2100 (nombre ou texte), sinon null. */
function anneeDe(v: Valeur): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d{4}\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : null;
}

/**
 * Mois : nombre 1-12 (ou texte numérique), nom français ou abréviation sans ambiguïté (« fév », « sept. », « juil »),
 * toute casse, accents facultatifs. Une date du tableur donne son mois. Sinon null.
 */
function moisDe(v: Valeur): number | null {
  if (v instanceof Date) return v.getUTCMonth() + 1;
  if (typeof v === "number") return Number.isInteger(v) && v >= 1 && v <= 12 ? v : null;
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (/^\d{1,2}$/.test(t)) return moisDe(Number(t));
  const s = simplifier(t);
  if (s.length < 3) return null;
  const candidats = MOIS.flatMap((m, i) => (m.startsWith(s) ? [i + 1] : []));
  return candidats.length === 1 ? candidats[0]! : null;
}

/** Charge le classeur (tous les onglets sont analysés par exceljs, aucun n'est encore lu ici). */
export async function chargerClasseur(octets: Buffer): Promise<ExcelJS.Workbook> {
  const classeur = new ExcelJS.Workbook();
  try {
    // Copie dans un ArrayBuffer neuf : le type attendu par exceljs, sans dépendre du découpage du tampon Node.
    await classeur.xlsx.load(new Uint8Array(octets).buffer);
  } catch {
    throw new ErreurClasseur("Ce fichier n'est pas un classeur Excel lisible.");
  }
  return classeur;
}

/** Lit le grand livre d'un classeur déjà chargé : ne demande que la feuille « COMPTES ». */
export async function lireGrandLivreDuClasseur(classeur: ExcelJS.Workbook): Promise<GrandLivre> {
  const feuille = classeur.getWorksheet(NOM_ONGLET);
  if (!feuille) throw new ErreurClasseur(`Le classeur n'a pas d'onglet nommé « ${NOM_ONGLET} ».`);

  // Toutes les lignes non vides de la feuille, avec leurs valeurs par numéro de colonne (1 = A).
  const rangees: { numero: number; valeurs: Valeur[] }[] = [];
  feuille.eachRow({ includeEmpty: false }, (row, numero) => {
    const brutes = row.values as ExcelJS.CellValue[];
    const valeurs: Valeur[] = [];
    for (let c = 1; c < brutes.length; c += 1) valeurs[c] = valeurDe(brutes[c]);
    rangees.push({ numero, valeurs });
  });

  // En-tête : les 8 colonnes attendues, consécutives, à partir de n'importe quelle colonne.
  let debut = -1;
  let indexEnTete = -1;
  for (let i = 0; i < rangees.length && debut < 0; i += 1) {
    const v = rangees[i]!.valeurs;
    for (let c = 1; c + COLONNES.length - 1 < v.length; c += 1) {
      const correspond = COLONNES.every((attendu, k) => {
        const s = simplifier(texteDe(v[c + k] ?? null));
        return s === attendu || (attendu === "commentaires" && s === "commentaire");
      });
      if (correspond) {
        debut = c;
        indexEnTete = i;
        break;
      }
    }
  }
  if (debut < 0) {
    throw new ErreurClasseur(
      `L'en-tête du grand livre est introuvable dans l'onglet ${NOM_ONGLET} (Année, Mois, Compte, Catégorie, Statut, Montant, Sous-Catégorie, Commentaires).`,
    );
  }

  const lignes: LigneClasseur[] = [];
  const ecartees: LigneEcartee[] = [];
  const diverses: LigneClasseur[] = [];
  for (const { numero, valeurs } of rangees.slice(indexEnTete + 1)) {
    const [vAnnee, vMois, vCompte, vCategorie, vStatut, vMontant, vSous, vCommentaire] = COLONNES.map(
      (_, k) => valeurs[debut + k] ?? null,
    ) as Valeur[];
    // Ligne sans aucune donnée (au plus un commentaire) : ignorée, ce n'est pas une opération.
    if ([vAnnee, vMois, vCompte, vCategorie, vStatut, vMontant, vSous].every((v) => texteDe(v ?? null) === "")) continue;

    const annee = anneeDe(vAnnee ?? null);
    const mois = moisDe(vMois ?? null);
    const compte = texteDe(vCompte ?? null);
    const categorie = texteDe(vCategorie ?? null);
    const statut = texteDe(vStatut ?? null);
    const montantCentimes = centimesDuTableur(vMontant ?? null);
    const statutSimple = simplifier(statut);

    // Motifs, dans l'ordre de priorité : une ligne de total ou de prévision n'est jamais une opération, une ligne
    // sans montant ou sans date lisible ne peut pas être importée, et seules les autres arrivent à « statut divers ».
    let motif: MotifEcart | null = null;
    if (simplifier(compte).startsWith("total") || simplifier(categorie).startsWith("total")) motif = "total";
    else if (statutSimple === "previsionnel") motif = "previsionnel";
    else if (montantCentimes === null) motif = "sans_montant";
    else if (annee === null || mois === null) motif = "date_illisible";
    else if (statutSimple !== "passe") motif = "statut_divers";

    const ligne: LigneClasseur = {
      numero,
      annee: annee ?? 0,
      mois: mois ?? 0,
      compte,
      categorie,
      statut,
      montantCentimes,
      sousCategorie: texteDe(vSous ?? null),
      commentaire: texteDe(vCommentaire ?? null),
    };
    if (motif === null) lignes.push(ligne);
    else {
      ecartees.push({ numero, annee, motif });
      if (motif === "statut_divers") diverses.push(ligne);
    }
  }
  return { lignes, ecartees, diverses };
}

/** Lit le grand livre (onglet « COMPTES ») d'un classeur Excel. */
export async function lireGrandLivre(octets: Buffer): Promise<GrandLivre> {
  return lireGrandLivreDuClasseur(await chargerClasseur(octets));
}
