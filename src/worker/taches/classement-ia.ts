// Tâche « classement-ia » : classe automatiquement, avec l'IA locale (Ollama), les groupes d'opérations que les règles
// ont laissés « à classer » (voir src/lib/comptes/classement-ia.ts). Toutes les 5 min : un relevé déposé est donc
// classé dans les minutes qui suivent, sans geste de l'utilisateur.
// Par passage : 300 groupes au plus, par lots de 15 ; `attendreIaLibre` avant chaque appel (une question posée à
// l'assistant passe toujours avant). Chaque lot est écrit dans sa propre transaction : un arrêt en cours de passage ne
// laisse aucun lot à moitié écrit, et le passage suivant reprend où celui-ci s'est arrêté (un groupe déjà classé n'est
// plus proposé). Idempotente : une règle existante n'est jamais écrasée.
// Ollama indisponible (NAS éteint, jour rouge) : la tâche échoue avec un message fixe, rien n'est classé, et les
// opérations restent dans « À classer » jusqu'au prochain passage réussi.
// Journal : compteurs seulement (jamais un libellé ni un montant), dont le nombre de groupes rangés en « Divers » faute
// de réponse lisible de l'IA ; audit `comptes.classement_ia` par passage utile.
import { journaliser } from "@/lib/audit";
import { chargerReferentielIa, deciderLot, enregistrerDecisions, groupesPourIa, TAILLE_LOT_IA } from "@/lib/comptes/classement-ia";
import { ErreurIaIndisponible, obtenirClientIa, type ClientIa } from "@/lib/ia/ollama";
import { attendreIaLibre } from "@/lib/ia/priorite";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_CLASSEMENT_IA = "classement-ia";
export const INTERVALLE_CLASSEMENT_IA_MINUTES = 5;
/** 300 groupes = 20 appels : tient largement dans l'expiration, même avec un modèle lent. */
const GROUPES_MAX_PAR_PASSAGE = 300;
/** Même préfixe que le tri des mails : l'accueil reconnaît ainsi une panne de l'assistant local. */
export const MESSAGE_CLASSEMENT_IA_INJOIGNABLE = "Ollama injoignable : classement des opérations reporté";

export function creerTacheClassementIa(opts: { ia?: () => ClientIa } = {}): DefinitionTache {
  return {
    nom: NOM_CLASSEMENT_IA,
    intervalleMinutes: INTERVALLE_CLASSEMENT_IA_MINUTES,
    expirationSecondes: 60 * 60,
    async executer({ signal }) {
      const groupes = await groupesPourIa(GROUPES_MAX_PAR_PASSAGE);
      if (groupes.length === 0) return;
      const ref = await chargerReferentielIa();
      const ia = (opts.ia ?? obtenirClientIa)();
      let groupesClasses = 0;
      let operations = 0;
      let replis = 0;
      let injoignable = false;
      for (let i = 0; i < groupes.length; i += TAILLE_LOT_IA) {
        if (signal.aborted) return;
        try {
          await attendreIaLibre(signal);
          const decisions = await deciderLot(ia, groupes.slice(i, i + TAILLE_LOT_IA), ref, signal);
          if (signal.aborted) return;
          const r = await enregistrerDecisions(decisions);
          groupesClasses += r.groupes;
          operations += r.operations;
          replis += r.replis;
        } catch (e) {
          if (signal.aborted) return;
          if (!(e instanceof ErreurIaIndisponible)) throw e;
          injoignable = true;
          break;
        }
      }
      if (operations > 0) {
        await journaliser({ utilisateurId: null, action: "comptes.classement_ia", details: { groupes: groupesClasses, operations, replis } });
        // « sans réponse lisible » : groupes rangés en « Divers » par le code, faute de réponse exploitable de l'IA.
        console.log(`[classement-ia] ${groupesClasses} groupe(s), ${operations} opération(s) classée(s), dont ${replis} groupe(s) sans réponse lisible de l'IA`);
      }
      if (injoignable) throw new Error(MESSAGE_CLASSEMENT_IA_INJOIGNABLE);
    },
  };
}

export const classementIa = creerTacheClassementIa();
