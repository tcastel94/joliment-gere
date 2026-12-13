// Classement des paiements par carte et des prélèvements par Claude (API Anthropic), conception du 13/12/2026
// (docs/superpowers/specs/2026-12-13-joliment-gere-classement-claude-design.md).
//
// Pourquoi : la petite IA locale ne connaît pas assez d'enseignes et range trop de commerçants en « Achats divers ».
// Jeff a décidé le 13/12/2026 que les libellés de ces deux familles peuvent sortir du réseau local ; les virements,
// les chèques et tout le reste (noms de personnes) restent classés par Ollama.
//
// Ce qui sort, et rien d'autre : la consigne (le foyer en une phrase, les noms des catégories et des biens), et pour
// chaque groupe son sens et son libellé NORMALISÉ (majuscules, sans chiffres : ni fin de numéro de carte, ni date, ni
// référence). Jamais un montant, une date, un numéro de compte.
//
// La consigne cite les noms des biens tels qu'ils sont en base : c'est le seul endroit où un chiffre peut sortir
// (un bien nommé avec un numéro).
//
// Garde-fous :
// - liste blanche : `peutPartirChezClaude` n'accepte qu'un groupe venu de relevés bancaires (jamais une ligne du
//   classeur, saisie à la main), dont le libellé est bien normalisé (lettres majuscules et espaces seulement) et
//   commence par un mot de carte ou de prélèvement (`peutSortir`, src/lib/comptes/famille-libelle.ts) ;
//   `deciderLotClaude` le revérifie et refuse le lot (erreur de programmation, avant tout appel) ;
// - plafond mensuel (le même que l'assistant) vérifié AVANT chaque appel ; consommation ajoutée après, y compris pour
//   un appel facturé qui échoue (refus, réponse hors schéma) ;
// - Claude ne bloque jamais le classement : plafond atteint, panne, refus ou réponse incomplète donnent un « repli »,
//   et l'appelant confie le lot à l'IA locale ;
// - le coût est compté au tarif de `coutMicrodollars`, quel que soit le modèle choisi : avec un modèle moins cher on
//   surestime la dépense ; ne pas choisir pour le classement un modèle plus cher que celui de l'assistant ;
// - limites connues : le plafond est vérifié avant l'appel, il peut donc être dépassé du coût d'un appel (quelques
//   centimes) ; un appel dont la réponse n'arrive pas (délai, coupure) n'est pas compté, faute de connaître son coût.
// Aucun libellé n'est écrit dans les logs, les erreurs ni le journal d'audit.
import { ajouterConsommation, consommationDuMois, plafondMensuel } from "@/lib/assistant/consommation";
import {
  consigneIa,
  messageLot,
  rejouerEssai,
  schemaClassements,
  traduireClassements,
  type BilanEssaiIa,
  type DecisionIa,
  type GroupePourIa,
  type OptionsEssai,
  type ReferentielIa,
  type ReponseClassements,
} from "@/lib/comptes/classement-ia";
import { peutSortir } from "@/lib/comptes/famille-libelle";
import { coutMicrodollars, ErreurClaudeFacturee, ErreurClaudeIndisponible, ErreurClaudeRefus, type ClientClaude } from "@/lib/ia/claude";
import { ErreurIaReponseInvalide } from "@/lib/ia/ollama";

/** Client Claude dont la réponse est un classement de lot. */
export type ClientClaudeClassement = ClientClaude<ReponseClassements>;

/**
 * Groupes envoyés à Claude en un appel. Plus que pour l'IA locale (15) : la consigne, qui pèse l'essentiel de l'envoi,
 * est ainsi payée moins souvent, et la réponse de 30 lignes reste loin de la limite de sortie du client.
 */
export const TAILLE_LOT_CLAUDE = 30;

/** Libellé normalisé attendu : lettres majuscules et espaces, rien d'autre (voir `normaliserLibelle`). */
const LIBELLE_NORMALISE = /^[A-Z]+(?: [A-Z]+)*$/;

/**
 * Vrai si ce groupe peut être envoyé à Claude : toutes ses opérations viennent d'un relevé bancaire, son libellé est
 * bien normalisé (aucun chiffre), et il commence par un mot de carte ou de prélèvement. Tout le reste reste local.
 */
export function peutPartirChezClaude(g: GroupePourIa): boolean {
  return g.horsReleve !== true && LIBELLE_NORMALISE.test(g.libelleNormalise) && peutSortir(g.libelleNormalise);
}

/** Pourquoi Claude n'a pas classé un lot ; dans tous les cas l'appelant le confie à l'IA locale. */
export type RaisonRepliClaude = "plafond" | "indisponible" | "refus" | "invalide";

/** Issue d'un lot : des décisions, ou un repli (rien n'a été décidé pour ce lot). */
export type IssueClaude = { type: "classe"; decisions: DecisionIa[] } | { type: "repli"; raison: RaisonRepliClaude };

/**
 * Demande à Claude le classement d'un lot de groupes « carte » ou « prélèvement ». Ne lève que pour une erreur de
 * programmation (libellé interdit dans le lot) ou une erreur inattendue ; tout le reste est un repli.
 */
export async function deciderLotClaude(client: ClientClaudeClassement, lot: GroupePourIa[], ref: ReferentielIa): Promise<IssueClaude> {
  if (lot.length === 0) return { type: "classe", decisions: [] };
  // Dernier rempart de la liste blanche : l'appelant a déjà trié, mais rien ne sort sans cette vérification.
  if (lot.some((g) => !peutPartirChezClaude(g))) {
    throw new Error("Un libellé qui n'est pas un paiement par carte ou un prélèvement lu dans un relevé ne peut pas être envoyé à Claude.");
  }
  // Plafond vérifié AVANT l'appel.
  if ((await consommationDuMois()) >= plafondMensuel()) return { type: "repli", raison: "plafond" };

  let sortie: Awaited<ReturnType<ClientClaudeClassement["repondre"]>>;
  try {
    sortie = await client.repondre({
      systeme: consigneIa(ref),
      utilisateur: messageLot(lot, (g) => g.libelleNormalise),
      schema: schemaClassements(ref),
    });
  } catch (e) {
    if (e instanceof ErreurClaudeFacturee) {
      // Appel facturé même s'il n'a rien donné : compté dans le plafond.
      await ajouterConsommation(coutMicrodollars(e.entree, e.sortie));
      return { type: "repli", raison: e instanceof ErreurClaudeRefus ? "refus" : "invalide" };
    }
    if (e instanceof ErreurClaudeIndisponible) return { type: "repli", raison: "indisponible" };
    throw e;
  }
  await ajouterConsommation(coutMicrodollars(sortie.entree, sortie.sortie));
  try {
    return { type: "classe", decisions: traduireClassements(sortie.reponse, lot, ref).map((d) => ({ ...d, parClaude: true })) };
  } catch (e) {
    // Réponse au bon format mais qui ne couvre pas tout le lot : on ne garde rien, le lot entier repart en local.
    if (e instanceof ErreurIaReponseInvalide) return { type: "repli", raison: "invalide" };
    throw e;
  }
}

/** Messages fixes d'un essai interrompu (aucune donnée dedans). */
export const MESSAGE_ESSAI_PLAFOND = "Le budget Claude du mois est atteint : essai interrompu.";
export const MESSAGE_ESSAI_INJOIGNABLE = "Claude n'a pas répondu (panne, clé refusée ou modèle inconnu) : essai interrompu.";

/**
 * Essai à blanc avec Claude : rejoue les groupes classés par l'IA, pas encore relus, dont le libellé est une carte ou
 * un prélèvement, et compare avec ce qui est en base. N'écrit ni règle ni opération, MAIS DÉPENSE : chaque appel est
 * compté dans le plafond mensuel. Plafond atteint ou Claude injoignable : l'essai s'arrête avec un message fixe (un
 * bilan partiel tromperait). Refus ou réponse incomplète : les groupes du lot sont comptés « sans réponse lisible »,
 * en « Divers », comme pour l'IA locale.
 */
export async function essayerClassementClaude(client: ClientClaudeClassement, opts: OptionsEssai = {}): Promise<BilanEssaiIa> {
  return rejouerEssai(
    async (lot, ref) => {
      const issue = await deciderLotClaude(client, lot, ref);
      if (issue.type === "classe") return issue.decisions;
      if (issue.raison === "plafond") throw new Error(MESSAGE_ESSAI_PLAFOND);
      if (issue.raison === "indisponible") throw new Error(MESSAGE_ESSAI_INJOIGNABLE);
      return lot.map((g) => ({ ...g, categorieId: ref.diversId, bienId: null, confiance: "basse" as const, repli: true }));
    },
    { ...opts, tailleLot: opts.tailleLot ?? TAILLE_LOT_CLAUDE, garder: peutPartirChezClaude },
  );
}
