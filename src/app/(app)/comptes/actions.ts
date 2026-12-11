"use server";
// Actions serveur de l'écran « Comptes » : dépôt d'un relevé bancaire (OFX) et reclassement d'une opération ; de
// l'écran « À classer » : classement d'un groupe (avec création d'une catégorie sur place) et confirmation d'un
// virement entre comptes ; et de l'écran « Classé par l'IA » : relecture d'un groupe (validation ou correction) et
// validation d'un geste de tous les groupes sûrs. Chacune commence par exigerSession(), valide ses champs (identifiants, valeurs permises) puis délègue aux services
// (src/lib/comptes/import-ofx.ts, src/lib/comptes/regles.ts, src/lib/comptes/virements.ts). Une entrée invalide donne un court message en français ou
// est ignorée, jamais une erreur 500. Aucune erreur brute n'est renvoyée ni écrite dans les logs : un `console.error`
// ne contient qu'une phrase fixe (ni nom de fichier, ni libellé, ni montant, ni numéro de compte), et l'issue d'un
// import (qui peut porter un écart en centimes) n'est jamais journalisée ici.
import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { exigerSession } from "@/lib/auth/cookie";
import { importerOfx, TAILLE_MAX_RELEVE, type IssueImport, type NouveauCompte } from "@/lib/comptes/import-ofx";
import { relireGroupeIa, validerGroupesSurs } from "@/lib/comptes/classement-ia";
import { classerGroupe, reclasserOperation } from "@/lib/comptes/regles";
import { confirmerVirement } from "@/lib/comptes/virements";
import { db } from "@/lib/db";
import { categorie, NATURES, SENS_REGLE, TITULAIRES_COMPTE, TYPES_COMPTE } from "@/lib/db/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Longueur maximale d'un nom de banque ou de compte saisi. */
const LONGUEUR_MAX_NOM = 100;

const MSG_GENERIQUE = "Le relevé n'a pas pu être importé. Réessayez dans quelques instants.";
const MSG_RECLASSEMENT = "Le classement n'a pas pu être enregistré.";
const MSG_DEJA_CLASSE = "Ce groupe était déjà classé.";
const MSG_VIREMENT = "Ce virement n'a pas pu être confirmé.";
const MSG_RELECTURE = "La relecture n'a pas pu être enregistrée.";
const MSG_DEJA_RELU = "Ce groupe était déjà relu.";
/** Longueur maximale d'un libellé normalisé reçu (bien au-delà des libellés bancaires réels). */
const LONGUEUR_MAX_LIBELLE = 500;
/** Longueur maximale du nom d'une catégorie créée sur place. */
const LONGUEUR_MAX_CATEGORIE = 60;
/** Valeur de la liste « Crédit » qui retire le crédit de l'opération (même valeur dans `detail-categorie.tsx`). */
const AUCUN_CREDIT = "aucun";
/** Valeur de la liste « Catégorie » qui demande une nouvelle catégorie (même valeur dans `a-classer/formulaires.tsx`). */
const NOUVELLE_CATEGORIE = "nouvelle";
/** « Ce fichier est trop lourd (5 Mo au plus). », d'après la limite du service. */
const MSG_TROP_LOURD = `Ce fichier est trop lourd (${(TAILLE_MAX_RELEVE / (1024 * 1024)).toLocaleString("fr-FR")} Mo au plus).`;

const refuse = (message: string): IssueImport => ({ etat: "refuse", message });
const texte = (formData: FormData, cle: string): string => {
  const v = formData.get(cle);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Importe un relevé déposé (champ `fichier`). Au second passage, après la question « À quel compte appartient ce
 * relevé ? », le formulaire porte soit `compteId` (compte existant encore sans numéro), soit `banque`, `libelle`,
 * `titulaire` et `type` (nouveau compte). Après un écart de solde, `accepterEcart=1` importe quand même.
 */
export async function importerReleveAction(formData: FormData): Promise<IssueImport> {
  const { utilisateur } = await exigerSession();
  const fichier = formData.get("fichier");
  if (!(fichier instanceof File) || fichier.size === 0) return refuse("Choisissez un fichier de relevé.");
  if (fichier.size > TAILLE_MAX_RELEVE) return refuse(MSG_TROP_LOURD);

  const options: { compteId?: string; nouveauCompte?: NouveauCompte; accepterEcart?: boolean } = {};
  const compteId = texte(formData, "compteId");
  const banque = texte(formData, "banque");
  if (compteId !== "") {
    if (!UUID.test(compteId)) return refuse("Ce compte n'existe pas.");
    options.compteId = compteId;
  } else if (formData.has("banque")) {
    const libelle = texte(formData, "libelle");
    const titulaire = texte(formData, "titulaire");
    const type = texte(formData, "type");
    const titulaireValide = (TITULAIRES_COMPTE as readonly string[]).includes(titulaire);
    const typeValide = (TYPES_COMPTE as readonly string[]).includes(type);
    if (banque === "" || libelle === "" || !titulaireValide || !typeValide) {
      return refuse("Indiquez la banque, le nom, le titulaire et le type du nouveau compte.");
    }
    if (banque.length > LONGUEUR_MAX_NOM || libelle.length > LONGUEUR_MAX_NOM) {
      return refuse(`Le nom de la banque et celui du compte font au plus ${LONGUEUR_MAX_NOM} caractères.`);
    }
    options.nouveauCompte = { banque, libelle, titulaire: titulaire as NouveauCompte["titulaire"], type: type as NouveauCompte["type"] };
  }
  if (formData.get("accepterEcart") === "1") options.accepterEcart = true;

  try {
    const issue = await importerOfx(Buffer.from(await fichier.arrayBuffer()), utilisateur.id, options);
    if (issue.etat === "importe") revalidatePath("/comptes");
    return issue;
  } catch {
    console.error("[comptes] erreur inattendue pendant l'import d'un relevé");
    return refuse(MSG_GENERIQUE);
  }
}

/**
 * Reclasse une opération (formulaire du détail d'une ligne, par `useActionState`) : champs `operationId`,
 * `categorieId`, `bienId` (vide = aucun bien), `creditId` et `semblables` (case cochée : faire pareil pour les
 * opérations semblables encore à classer). `creditId` vide ou absent (« Garder ») garde le crédit actuel de
 * l'opération, `aucun` le retire, un identifiant le pose (voir `Cible` dans src/lib/comptes/regles.ts). Renvoie null
 * si c'est enregistré, sinon un court message affiché près du formulaire.
 */
export async function reclasserOperationAction(_precedent: string | null, formData: FormData): Promise<string | null> {
  const { utilisateur } = await exigerSession();
  const operationId = texte(formData, "operationId");
  const categorieId = texte(formData, "categorieId");
  const bienId = texte(formData, "bienId");
  const creditId = texte(formData, "creditId");
  if (!UUID.test(operationId) || (bienId !== "" && !UUID.test(bienId))) return MSG_RECLASSEMENT;
  if (creditId !== "" && creditId !== AUCUN_CREDIT && !UUID.test(creditId)) return MSG_RECLASSEMENT;
  if (!UUID.test(categorieId)) return "Choisissez une catégorie.";
  // Champ « Crédit » : clé absente de la cible pour « Garder » (le service garde alors le crédit actuel).
  const credit = creditId === "" ? {} : { creditId: creditId === AUCUN_CREDIT ? null : creditId };
  let classees = 0;
  try {
    classees = await reclasserOperation(
      operationId,
      { categorieId, bienId: bienId === "" ? null : bienId, ...credit },
      formData.get("semblables") === "on",
      utilisateur.id,
    );
  } catch {
    console.error("[comptes] erreur inattendue pendant un reclassement");
  }
  revalidatePath("/comptes");
  return classees > 0 ? null : MSG_RECLASSEMENT;
}

/**
 * Catégorie de ce nom, sans tenir compte des majuscules : la catégorie existante est reprise ; sinon elle est créée
 * avec la nature donnée (`on conflict do nothing` : si l'autre utilisateur vient de la créer sous le même nom exact,
 * c'est la sienne qui est reprise). Renvoie son identifiant.
 */
async function categorieDuNom(nom: string, nature: (typeof NATURES)[number]): Promise<string> {
  const memeNom = sql`lower(${categorie.nom}) = lower(${nom})`;
  const [existante] = await db.select({ id: categorie.id }).from(categorie).where(memeNom).limit(1);
  if (existante) return existante.id;
  const [creee] = await db.insert(categorie).values({ nom, nature }).onConflictDoNothing({ target: categorie.nom }).returning({ id: categorie.id });
  if (creee) return creee.id;
  const [concurrente] = await db.select({ id: categorie.id }).from(categorie).where(eq(categorie.nom, nom)).limit(1);
  if (!concurrente) throw new Error("Catégorie introuvable après sa création.");
  return concurrente.id;
}

/**
 * Classe d'un geste un groupe de l'écran « À classer » (formulaire par `useActionState`) : champs `libelle` (libellé
 * normalisé du groupe ; vide pour le groupe « Sans libellé », classé sans règle), `sens` (`entree` | `sortie`), `bienId` (vide = aucun bien) et soit `categorieId`, soit
 * `categorieId=nouvelle` avec `nouvelleCategorie` (nom, 1 à 60 caractères ; un nom qui existe déjà, majuscules mises à
 * part, reprend la catégorie existante) et `nature`. Renvoie null si c'est enregistré (les écrans « À classer » et
 * « Comptes » sont alors revalidés), « Ce groupe était déjà classé. » si plus aucune de ses opérations n'était à
 * classer (l'écran n'est pas rechargé, pour que le message reste visible), sinon un court message d'échec.
 */
export async function classerGroupeAction(_precedent: string | null, formData: FormData): Promise<string | null> {
  const { utilisateur } = await exigerSession();
  const libelle = texte(formData, "libelle");
  const sens = texte(formData, "sens");
  const bienId = texte(formData, "bienId");
  let categorieId = texte(formData, "categorieId");
  // Libellé vide permis (groupe « Sans libellé », classé sans règle), mais le champ doit être présent.
  if (!formData.has("libelle") || libelle.length > LONGUEUR_MAX_LIBELLE || !(SENS_REGLE as readonly string[]).includes(sens)) return MSG_RECLASSEMENT;
  if (bienId !== "" && !UUID.test(bienId)) return MSG_RECLASSEMENT;
  const nouvelle = categorieId === NOUVELLE_CATEGORIE;
  const nom = texte(formData, "nouvelleCategorie");
  const nature = texte(formData, "nature");
  if (nouvelle) {
    if (nom === "" || nom.length > LONGUEUR_MAX_CATEGORIE) return `Le nom de la nouvelle catégorie fait de 1 à ${LONGUEUR_MAX_CATEGORIE} caractères.`;
    if (!(NATURES as readonly string[]).includes(nature)) return "Choisissez le type de la nouvelle catégorie.";
  } else if (!UUID.test(categorieId)) {
    return "Choisissez une catégorie.";
  }
  let classees: number;
  try {
    if (nouvelle) categorieId = await categorieDuNom(nom, nature as (typeof NATURES)[number]);
    classees = await classerGroupe(
      { libelleNormalise: libelle, sens: sens as (typeof SENS_REGLE)[number] },
      { categorieId, bienId: bienId === "" ? null : bienId },
      utilisateur.id,
    );
  } catch {
    console.error("[comptes] erreur inattendue pendant le classement d'un groupe");
    return MSG_RECLASSEMENT;
  }
  if (classees === 0) return MSG_DEJA_CLASSE;
  revalidatePath("/comptes/a-classer");
  revalidatePath("/comptes");
  return null;
}

/**
 * Confirme une paire proposée comme virement entre les comptes du foyer (formulaire par `useActionState`) : champs
 * `sortieId`, `entreeId` et `toujours` (case cochée : poser les règles pour les prochains mouvements entre ces deux
 * comptes). Renvoie null si c'est enregistré (écrans revalidés), sinon un court message ; une paire devenue invalide
 * (l'une des opérations classée entre-temps) est refusée par le service sans rien modifier.
 */
export async function confirmerVirementAction(_precedent: string | null, formData: FormData): Promise<string | null> {
  const { utilisateur } = await exigerSession();
  const sortieId = texte(formData, "sortieId");
  const entreeId = texte(formData, "entreeId");
  if (!UUID.test(sortieId) || !UUID.test(entreeId) || sortieId === entreeId) return MSG_VIREMENT;
  try {
    await confirmerVirement(sortieId, entreeId, formData.get("toujours") === "on", utilisateur.id);
  } catch {
    console.error("[comptes] un virement entre comptes n'a pas pu être confirmé");
    return MSG_VIREMENT;
  }
  revalidatePath("/comptes/a-classer");
  revalidatePath("/comptes");
  return null;
}

/** Revalide les trois écrans que touche une relecture. */
function revaliderRelecture(): void {
  revalidatePath("/comptes/classe-par-ia");
  revalidatePath("/comptes/a-classer");
  revalidatePath("/comptes");
}

/**
 * Relit un groupe classé par l'IA (formulaire par `useActionState`) : champs `regleId`, `categorieId` et `bienId`
 * (vide = aucun bien), préremplis avec le choix de l'IA. Inchangés, le groupe est validé ; modifiés, il est corrigé
 * (la règle et toutes ses opérations suivent). Renvoie null si c'est enregistré, « Ce groupe était déjà relu. » si
 * l'autre utilisateur l'a relu entre-temps, sinon un court message d'échec.
 */
export async function relireGroupeIaAction(_precedent: string | null, formData: FormData): Promise<string | null> {
  const { utilisateur } = await exigerSession();
  const regleId = texte(formData, "regleId");
  const categorieId = texte(formData, "categorieId");
  const bienId = texte(formData, "bienId");
  if (!UUID.test(regleId) || (bienId !== "" && !UUID.test(bienId))) return MSG_RELECTURE;
  if (!UUID.test(categorieId)) return "Choisissez une catégorie.";
  let operations: number | null;
  try {
    operations = await relireGroupeIa(regleId, { categorieId, bienId: bienId === "" ? null : bienId }, utilisateur.id);
  } catch {
    console.error("[comptes] erreur inattendue pendant la relecture d'un groupe classé par l'IA");
    return MSG_RELECTURE;
  }
  if (operations === null) return MSG_DEJA_RELU;
  revaliderRelecture();
  return null;
}

/** Valide d'un geste tous les groupes que l'IA a classés avec une certitude haute. Renvoie null, ou un court message. */
export async function validerGroupesSursAction(): Promise<string | null> {
  const { utilisateur } = await exigerSession();
  try {
    await validerGroupesSurs(utilisateur.id);
  } catch {
    console.error("[comptes] erreur inattendue pendant la validation des groupes sûrs");
    return MSG_RELECTURE;
  }
  revaliderRelecture();
  return null;
}
