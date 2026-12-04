// Tables de correspondance du classeur (spec Bloc 2 §7) : libellés de comptes du classeur → compte de l'appli ou
// « exclu », écritures de catégories → catégorie, nature et bien, lignes de statut divers → importer ou ignorer, et,
// facultatif, type des biens (section `biens`, écrite à la main).
// Le fichier JSON vit HORS du dépôt (il contient des noms réels) : l'import à blanc le crée ou le complète, Jeff le
// valide à la main avec `vi`. Il est donc écrit avec une indentation de 2 espaces et des clés triées (diffs stables),
// et validé strictement à la relecture (une clé inconnue est refusée : une faute de frappe ne passe jamais en silence).
// Une proposition n'est jamais une décision : tout ce qui est proposé est `a_decider`, et une entrée déjà présente
// dans le fichier n'est jamais modifiée.
import { z } from "zod";
import { NATURES, TITULAIRES_COMPTE, TYPES_BIEN, TYPES_COMPTE } from "@/lib/db/schema/comptes";
import { ErreurClasseur, type LigneClasseur } from "@/lib/classeur/lecture";

export type Nature = (typeof NATURES)[number];

const EntreeCompte = z
  .strictObject({
    decision: z.enum(["a_decider", "exclu", "compte"]),
    banque: z.string().trim().min(1).optional(),
    libelle: z.string().trim().min(1).optional(),
    titulaire: z.enum(TITULAIRES_COMPTE).optional(),
    type: z.enum(TYPES_COMPTE).optional(),
    /** "AAAA-MM" : compte fermé depuis la fin de ce mois. */
    closLe: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "closLe s'écrit AAAA-MM")
      .optional(),
  })
  .refine((e) => e.decision !== "compte" || (e.banque && e.libelle && e.titulaire && e.type), {
    message: "un compte à importer doit avoir banque, libelle, titulaire et type",
  });

/** `categorie` vide sur une entrée `valide` : les lignes sont importées sans catégorie (à classer dans l'appli). */
const EntreeCategorie = z.strictObject({
  decision: z.enum(["a_decider", "valide"]),
  categorie: z.string().trim(),
  nature: z.enum(NATURES),
  bien: z.string().trim().min(1).nullable(),
});

export const Correspondance = z.strictObject({
  comptes: z.record(z.string(), EntreeCompte),
  categories: z.record(z.string(), EntreeCategorie),
  lignesDiverses: z.record(z.string().regex(/^\d+$/), z.enum(["a_decider", "importer", "ignorer"])),
  /**
   * Facultatif, écrit à la main : type de bien (`residence_principale` ou `locatif`) par nom de bien. Un bien nommé ici
   * reçoit ce type à chaque import (création ou correction) ; un bien absent d'ici et inconnu est créé « locatif ».
   */
  biens: z.record(z.string().trim().min(1), z.enum(TYPES_BIEN)).optional(),
});
export type Correspondance = z.infer<typeof Correspondance>;
export type EntreeCompte = z.infer<typeof EntreeCompte>;
export type EntreeCategorie = z.infer<typeof EntreeCategorie>;

/** Copie dont les clés de chaque objet sont triées, à toute profondeur. */
function trier(valeur: unknown): unknown {
  if (Array.isArray(valeur)) return valeur.map(trier);
  if (valeur !== null && typeof valeur === "object") {
    return Object.fromEntries(
      Object.keys(valeur)
        .sort()
        .map((k) => [k, trier((valeur as Record<string, unknown>)[k])]),
    );
  }
  return valeur;
}

/** Texte du fichier de correspondance : JSON indenté de 2 espaces, clés triées, fin de ligne finale. */
export function ecrireCorrespondance(c: Correspondance): string {
  return `${JSON.stringify(trier(c), null, 2)}\n`;
}

/**
 * Relit et valide le fichier de correspondance. Le message d'erreur situe le problème (section, rang de l'entrée)
 * sans citer de nom ni de valeur.
 */
export function lireCorrespondance(texte: string): Correspondance {
  let json: unknown;
  try {
    json = JSON.parse(texte);
  } catch {
    throw new ErreurClasseur("Le fichier de correspondance n'est pas du JSON valide.");
  }
  const lu = Correspondance.safeParse(json);
  if (lu.success) return lu.data;
  const problemes = lu.error.issues.slice(0, 5).map((p) => {
    const [section, cle] = p.path;
    if (typeof section !== "string") return p.message;
    const entrees = (json as Record<string, unknown>)[section];
    const rang = typeof cle === "string" && entrees && typeof entrees === "object" ? Object.keys(entrees).indexOf(cle) + 1 : 0;
    return rang > 0 ? `${section}, entrée n° ${rang} : ${p.message}` : `${section} : ${p.message}`;
  });
  throw new ErreurClasseur(`Fichier de correspondance invalide (${lu.error.issues.length} problème(s)) : ${problemes.join(" ; ")}.`);
}

/** Clé de regroupement : casse, accents et espaces ignorés. */
function cleDeGroupe(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, "");
}

const espacesReduits = (t: string) => t.trim().replace(/\s+/g, " ");

/** Fin d'écriture → nature, du plus long au plus court (« PASSIF Vie » avant « Vie »…). Comparaison sur `cleDeGroupe`. */
const NATURES_PAR_SUFFIXE: [string, Nature][] = (
  [
    ["Transfert interne", "transfert_interne"],
    ["PASSIF Confort", "confort"],
    ["PASSIF Vie", "vie_courante"],
    ["Revenus", "revenu"],
    ["Charges", "charge"],
    ["Travaux", "travaux"],
    ["Divers", "divers"],
    ["Regul", "regularisation"],
    ["Bien", "acquisition"],
  ] as [string, Nature][]
).sort((a, b) => b[0].length - a[0].length);

/**
 * Proposition pour une écriture « titulaire - bien nature » (ex. « JM - Chessy Charges ») : nature d'après la fin
 * de l'écriture (sinon `divers`), bien d'après le reste s'il correspond (casse et accents ignorés) à un bien connu.
 */
function proposerCategorie(ecriture: string, biensConnus: string[]): EntreeCategorie {
  const nom = espacesReduits(ecriture);
  const tiret = /^\S.*?\s*-\s*(.+)$/.exec(nom);
  const reste = tiret ? tiret[1]! : nom;
  let nature: Nature = "divers";
  let avantNature = reste;
  for (const [suffixe, n] of NATURES_PAR_SUFFIXE) {
    const mots = suffixe.split(" ").length;
    const morceaux = reste.split(" ");
    if (morceaux.length >= mots && cleDeGroupe(morceaux.slice(-mots).join(" ")) === cleDeGroupe(suffixe)) {
      nature = n;
      avantNature = morceaux.slice(0, -mots).join(" ");
      break;
    }
  }
  const bien = avantNature ? (biensConnus.find((b) => cleDeGroupe(b) === cleDeGroupe(avantNature)) ?? null) : null;
  return { decision: "a_decider", categorie: nom, nature, bien };
}

/**
 * Écriture représentative de chaque groupe de variantes : la plus fréquente, la première rencontrée en cas d'égalité.
 * Renvoie, pour chaque écriture, la représentante de son groupe.
 */
function representantes(ecritures: string[]): Map<string, string> {
  const compte = new Map<string, Map<string, number>>();
  for (const e of ecritures) {
    const g = cleDeGroupe(e);
    const variantes = compte.get(g) ?? new Map<string, number>();
    variantes.set(e, (variantes.get(e) ?? 0) + 1);
    compte.set(g, variantes);
  }
  const resultat = new Map<string, string>();
  for (const variantes of compte.values()) {
    let meilleure = "";
    let n = 0;
    for (const [v, k] of variantes) {
      if (k > n) [meilleure, n] = [v, k];
    }
    for (const v of variantes.keys()) resultat.set(v, meilleure);
  }
  return resultat;
}

/**
 * Complète une table de correspondance avec tout ce que les lignes nomment et qu'elle ne connaît pas encore.
 * `lignes` : lignes gardées et lignes de statut divers (une ligne dont le statut n'est pas « passé » est proposée dans
 * `lignesDiverses`). `biensConnus` : noms de la table `bien`, fournis par l'appelant. Les variantes d'une même
 * écriture (casse, espaces, accents) reçoivent la même proposition ; une variante nouvelle d'un groupe déjà présent
 * dans `existante` reprend la catégorie, la nature et le bien de l'entrée existante, mais reste `a_decider`.
 */
export function proposerCorrespondance(lignes: LigneClasseur[], existante?: Correspondance, biensConnus: string[] = []): Correspondance {
  const resultat: Correspondance = {
    comptes: { ...existante?.comptes },
    categories: { ...existante?.categories },
    lignesDiverses: { ...existante?.lignesDiverses },
    // Section écrite à la main : jamais proposée, toujours gardée telle quelle.
    ...(existante?.biens ? { biens: { ...existante.biens } } : {}),
  };

  const comptes = lignes.map((l) => l.compte).filter((c) => c !== "");
  const repComptes = representantes(comptes);
  for (const c of comptes) {
    if (!(c in resultat.comptes)) resultat.comptes[c] = { decision: "a_decider", libelle: espacesReduits(repComptes.get(c)!) };
  }

  const ecritures = lignes.map((l) => l.categorie).filter((c) => c !== "");
  const repCategories = representantes(ecritures);
  // Entrées déjà présentes, par groupe : une nouvelle variante reprend leur proposition.
  const existantesParGroupe = new Map<string, EntreeCategorie>();
  for (const [e, entree] of Object.entries(existante?.categories ?? {})) {
    const g = cleDeGroupe(e);
    if (!existantesParGroupe.has(g) || entree.decision === "valide") existantesParGroupe.set(g, entree);
  }
  for (const e of ecritures) {
    if (e in resultat.categories) continue;
    const deja = existantesParGroupe.get(cleDeGroupe(e));
    resultat.categories[e] = deja
      ? { decision: "a_decider", categorie: deja.categorie, nature: deja.nature, bien: deja.bien }
      : proposerCategorie(repCategories.get(e)!, biensConnus);
  }

  for (const l of lignes) {
    if (cleDeGroupe(l.statut) === "passe") continue;
    const numero = String(l.numero);
    if (!(numero in resultat.lignesDiverses)) resultat.lignesDiverses[numero] = "a_decider";
  }
  return resultat;
}
