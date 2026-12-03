"use server";
// Actions serveur de l'écran « Comptes » : dépôt d'un relevé bancaire (OFX) et reclassement d'une opération.
// Chacune commence par exigerSession(), valide ses champs (identifiants, valeurs permises) puis délègue aux services
// (src/lib/comptes/import-ofx.ts, src/lib/comptes/regles.ts). Une entrée invalide donne un court message en français ou
// est ignorée, jamais une erreur 500. Aucune erreur brute n'est renvoyée ni écrite dans les logs : un `console.error`
// ne contient qu'une phrase fixe (ni nom de fichier, ni libellé, ni montant, ni numéro de compte), et l'issue d'un
// import (qui peut porter un écart en centimes) n'est jamais journalisée ici.
import { revalidatePath } from "next/cache";
import { exigerSession } from "@/lib/auth/cookie";
import { importerOfx, TAILLE_MAX_RELEVE, type IssueImport, type NouveauCompte } from "@/lib/comptes/import-ofx";
import { reclasserOperation } from "@/lib/comptes/regles";
import { TITULAIRES_COMPTE, TYPES_COMPTE } from "@/lib/db/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Longueur maximale d'un nom de banque ou de compte saisi. */
const LONGUEUR_MAX_NOM = 100;

const MSG_GENERIQUE = "Le relevé n'a pas pu être importé. Réessayez dans quelques instants.";
const MSG_RECLASSEMENT = "Le classement n'a pas pu être enregistré.";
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
 * `categorieId`, `bienId` (vide = aucun bien) et `semblables` (case cochée : faire pareil pour les opérations
 * semblables encore à classer). Le crédit de l'opération n'est jamais modifié ici (le formulaire n'a pas de champ
 * « Crédit »). Renvoie null si c'est enregistré, sinon un court message affiché près du formulaire.
 */
export async function reclasserOperationAction(_precedent: string | null, formData: FormData): Promise<string | null> {
  const { utilisateur } = await exigerSession();
  const operationId = texte(formData, "operationId");
  const categorieId = texte(formData, "categorieId");
  const bienId = texte(formData, "bienId");
  if (!UUID.test(operationId) || (bienId !== "" && !UUID.test(bienId))) return MSG_RECLASSEMENT;
  if (!UUID.test(categorieId)) return "Choisissez une catégorie.";
  let classees = 0;
  try {
    classees = await reclasserOperation(operationId, { categorieId, bienId: bienId === "" ? null : bienId }, formData.get("semblables") === "on", utilisateur.id);
  } catch {
    console.error("[comptes] erreur inattendue pendant un reclassement");
  }
  revalidatePath("/comptes");
  return classees > 0 ? null : MSG_RECLASSEMENT;
}
