"use server";
// Actions serveur des écrans « Crédits » : enregistrement d'une fiche (création ou modification), validation d'une
// fiche et rattachement d'un groupe de prélèvements à un crédit. Chacune commence par exigerSession(), lit et valide
// ses champs (src/lib/credits/saisie.ts) puis délègue au service (src/lib/credits/service.ts). Une saisie invalide
// donne un court message en français (`ErreurSaisieCredit`), jamais une erreur 500. Un `console.error` ne contient
// qu'une phrase fixe : ni montant, ni libellé, ni nom de banque.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigerSession } from "@/lib/auth/cookie";
import { ErreurSaisieCredit } from "@/lib/credits/echeancier";
import { lireSaisieCredit } from "@/lib/credits/saisie";
import { enregistrerCredit, rattacherMensualites, validerCredit } from "@/lib/credits/service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Longueur maximale d'un libellé normalisé reçu (bien au-delà des libellés bancaires réels). */
const LONGUEUR_MAX_LIBELLE = 500;
/** Champs texte du formulaire d'une fiche (même liste que `formulaire-credit.tsx`). */
const CHAMPS = [
  "libelle",
  "banque",
  "bienId",
  "capital",
  "taux",
  "dureeMois",
  "debut",
  "differeType",
  "differeMois",
  "mensualite",
  "assurance",
  "repereCrd",
  "repereJour",
] as const;

const MSG_FICHE = "La fiche n'a pas pu être enregistrée. Réessayez dans quelques instants.";
const MSG_VALIDATION = "La fiche n'a pas pu être validée.";
const MSG_RATTACHEMENT = "Les prélèvements n'ont pas pu être rattachés.";

/** État du formulaire d'une fiche : le message d'erreur et les valeurs envoyées (pour ne pas perdre la saisie). */
export type EtatFormulaireCredit = { erreur: string; valeurs: Record<string, string>; envoi: number } | null;

const texte = (formData: FormData, cle: string): string => {
  const v = formData.get(cle);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Enregistre une fiche (formulaire par `useActionState`) : champs de `CHAMPS`, plus `id` pour une modification. En cas
 * de succès, les écrans sont revalidés et l'on va sur la fiche (`/credits/<id>`), qui est alors « à valider » ;
 * sinon l'état porte le message et les valeurs saisies.
 */
export async function enregistrerCreditAction(precedent: EtatFormulaireCredit, formData: FormData): Promise<EtatFormulaireCredit> {
  const { utilisateur } = await exigerSession();
  const valeurs: Record<string, string> = Object.fromEntries(CHAMPS.map((c) => [c, texte(formData, c)]));
  const echec = (erreur: string): EtatFormulaireCredit => ({ erreur, valeurs, envoi: (precedent?.envoi ?? 0) + 1 });
  const id = texte(formData, "id");
  if (id !== "" && !UUID.test(id)) return echec("Ce crédit n'existe pas.");
  let creditId: string;
  try {
    const saisie = lireSaisieCredit((c) => valeurs[c] ?? "");
    creditId = await enregistrerCredit(id === "" ? saisie : { ...saisie, id }, utilisateur.id);
  } catch (e) {
    if (e instanceof ErreurSaisieCredit) return echec(e.message);
    console.error("[credits] erreur inattendue pendant l'enregistrement d'une fiche");
    return echec(MSG_FICHE);
  }
  revalidatePath("/credits");
  revalidatePath(`/credits/${creditId}`);
  revalidatePath("/comptes");
  redirect(`/credits/${creditId}`);
}

/** Valide une fiche (champ `creditId`) ; renvoie null si c'est fait, sinon un court message. */
export async function validerCreditAction(_precedent: string | null, formData: FormData): Promise<string | null> {
  const { utilisateur } = await exigerSession();
  const creditId = texte(formData, "creditId");
  if (!UUID.test(creditId)) return MSG_VALIDATION;
  try {
    await validerCredit(creditId, utilisateur.id);
  } catch (e) {
    if (e instanceof ErreurSaisieCredit) return e.message;
    console.error("[credits] erreur inattendue pendant la validation d'une fiche");
    return MSG_VALIDATION;
  }
  revalidatePath("/credits");
  revalidatePath(`/credits/${creditId}`);
  revalidatePath("/comptes");
  return null;
}

/** Issue du formulaire de rattachement : un message, d'erreur ou d'information ; null si rien à dire. */
export type EtatRattachement = { texte: string; erreur: boolean } | null;

/**
 * Rattache un groupe de prélèvements à un crédit : champs `creditId`, `groupe` (« <montant en centimes>:<libellé
 * normalisé> », valeur d'une option de la liste) et `categorieId` (facultatif : catégorie de la règle si aucune règle
 * n'en décide déjà). Renvoie null si c'est fait (écrans revalidés), un message d'information si la catégorie choisie
 * n'a pas été retenue, sinon un message d'erreur.
 */
export async function lierMensualitesAction(_precedent: EtatRattachement, formData: FormData): Promise<EtatRattachement> {
  const { utilisateur } = await exigerSession();
  const erreur = (texte: string): EtatRattachement => ({ texte, erreur: true });
  const creditId = texte(formData, "creditId");
  const groupe = /^(\d{1,10}):(.+)$/.exec(texte(formData, "groupe"));
  const categorieId = texte(formData, "categorieId");
  if (!UUID.test(creditId)) return erreur(MSG_RATTACHEMENT);
  // Montant entier de 1 à 2³¹ − 1 (colonne `integer`) ; au-delà, ce n'est pas un groupe proposé par l'écran.
  if (!groupe || groupe[2]!.length > LONGUEUR_MAX_LIBELLE || Number(groupe[1]) < 1 || Number(groupe[1]) > 2_147_483_647) {
    return erreur("Choisissez un groupe de prélèvements.");
  }
  if (categorieId !== "" && !UUID.test(categorieId)) return erreur("Cette catégorie n'existe plus.");
  let categorieGardee: boolean;
  try {
    const issue = await rattacherMensualites(
      creditId,
      { libelleNormalise: groupe[2]!, montantCentimes: Number(groupe[1]), ...(categorieId === "" ? {} : { categorieId }) },
      utilisateur.id,
    );
    categorieGardee = issue.categorieGardee;
  } catch (e) {
    if (e instanceof ErreurSaisieCredit) return erreur(e.message);
    console.error("[credits] erreur inattendue pendant le rattachement de prélèvements");
    return erreur(MSG_RATTACHEMENT);
  }
  revalidatePath(`/credits/${creditId}`);
  revalidatePath("/comptes");
  revalidatePath("/comptes/a-classer");
  return categorieGardee ? { texte: "Prélèvements rattachés. Ces prélèvements gardent leur catégorie actuelle.", erreur: false } : null;
}
