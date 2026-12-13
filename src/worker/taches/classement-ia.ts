// Tâche « classement-ia » : classe automatiquement les groupes d'opérations que les règles ont laissés « à classer »
// (voir src/lib/comptes/classement-ia.ts). Toutes les 5 min : un relevé déposé est donc classé dans les minutes qui
// suivent, sans geste de l'utilisateur.
//
// Deux moteurs (conception du 13/12/2026) :
// - Claude, SEULEMENT si JG_CLASSEMENT_CLAUDE=1 et qu'une clé API est enregistrée, et SEULEMENT pour les groupes dont le
//   libellé est un paiement par carte ou un prélèvement (liste blanche de src/lib/comptes/famille-libelle.ts) ; il
//   reçoit le libellé normalisé, jamais un montant ; lots de 30, sous le plafond mensuel de l'assistant ;
// - l'IA locale (Ollama) pour tout le reste (virements, chèques, formes inconnues : des noms de personnes y figurent),
//   et pour tout lot que Claude n'a pas classé (plafond atteint, panne, refus, réponse incomplète). Claude ne bloque
//   donc jamais le classement. Après un plafond atteint ou une panne, Claude n'est plus tenté dans le passage.
// Sans Claude (cas par défaut), la tâche se comporte exactement comme avant : tout va à Ollama.
//
// Par passage : 300 groupes au plus. Claude passe d'abord (appel distant : il n'attend pas que la carte graphique du
// NAS soit libre), puis Ollama par lots de 15, avec `attendreIaLibre` avant chaque appel (une question posée à
// l'assistant passe toujours avant). Chaque lot est écrit dans sa propre transaction : un arrêt en cours de passage ne
// laisse aucun lot à moitié écrit, et le passage suivant reprend où celui-ci s'est arrêté (un groupe déjà classé n'est
// plus proposé). Idempotente : une règle existante n'est jamais écrasée.
// Ollama indisponible (NAS éteint, jour rouge) : la tâche échoue avec un message fixe ; ce que Claude a classé avant
// reste écrit, le reste attend dans « À classer » jusqu'au prochain passage réussi.
// Journal : compteurs seulement (jamais un libellé ni un montant), dont le nombre de groupes rangés en « Divers » faute
// de réponse lisible, le nombre de groupes classés par Claude et le nombre de groupes qui lui ont été envoyés ; audit
// `comptes.classement_ia` par passage utile (ou dès qu'un groupe est parti chez Claude).
import { journaliser } from "@/lib/audit";
import { deciderLotClaude, TAILLE_LOT_CLAUDE, type ClientClaudeClassement } from "@/lib/comptes/classement-claude";
import { chargerReferentielIa, deciderLot, enregistrerDecisions, groupesPourIa, TAILLE_LOT_IA, type GroupePourIa, type ReponseClassements } from "@/lib/comptes/classement-ia";
import { peutSortir } from "@/lib/comptes/famille-libelle";
import { obtenirClientClaudeClassement } from "@/lib/ia/claude";
import { ErreurIaIndisponible, obtenirClientIa, type ClientIa } from "@/lib/ia/ollama";
import { attendreIaLibre } from "@/lib/ia/priorite";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_CLASSEMENT_IA = "classement-ia";
export const INTERVALLE_CLASSEMENT_IA_MINUTES = 5;
/** 300 groupes = 20 appels à l'IA locale au plus : tient largement dans l'expiration, même avec un modèle lent. */
const GROUPES_MAX_PAR_PASSAGE = 300;
/** Même préfixe que le tri des mails : l'accueil reconnaît ainsi une panne de l'assistant local. */
export const MESSAGE_CLASSEMENT_IA_INJOIGNABLE = "Ollama injoignable : classement des opérations reporté";

/**
 * `ia` et `claude` : clients de remplacement pour les tests. Par défaut, le client Ollama habituel, et le client Claude
 * du classement, qui est null tant que JG_CLASSEMENT_CLAUDE ne vaut pas « 1 » ou qu'aucune clé n'est enregistrée.
 */
export function creerTacheClassementIa(opts: { ia?: () => ClientIa; claude?: () => Promise<ClientClaudeClassement | null> } = {}): DefinitionTache {
  return {
    nom: NOM_CLASSEMENT_IA,
    intervalleMinutes: INTERVALLE_CLASSEMENT_IA_MINUTES,
    expirationSecondes: 60 * 60,
    async executer({ signal }) {
      const groupes = await groupesPourIa(GROUPES_MAX_PAR_PASSAGE);
      if (groupes.length === 0) return;
      const ref = await chargerReferentielIa();
      const ia = (opts.ia ?? obtenirClientIa)();
      const claude = await (opts.claude ?? (() => obtenirClientClaudeClassement<ReponseClassements>()))();

      // Aiguillage : sans Claude, tout reste local. Avec Claude, seules les cartes et les prélèvements peuvent sortir.
      const pourClaude = claude ? groupes.filter((g) => peutSortir(g.libelleNormalise)) : [];
      const locaux: GroupePourIa[] = claude ? groupes.filter((g) => !peutSortir(g.libelleNormalise)) : [...groupes];

      const bilan = { groupes: 0, operations: 0, replis: 0, parClaude: 0, envoyesClaude: 0 };
      const ajouter = (r: { groupes: number; operations: number; replis: number; parClaude: number }) => {
        bilan.groupes += r.groupes;
        bilan.operations += r.operations;
        bilan.replis += r.replis;
        bilan.parClaude += r.parClaude;
      };
      /** Trace du passage : écrite dès qu'une opération est classée ou qu'un groupe est parti chez Claude. */
      const journaliserPassage = async () => {
        if (bilan.operations === 0 && bilan.envoyesClaude === 0) return;
        await journaliser({ utilisateurId: null, action: "comptes.classement_ia", details: { ...bilan } });
        // « sans réponse lisible » : groupes rangés en « Divers » par le code, faute de réponse exploitable de l'IA.
        console.log(
          `[classement-ia] ${bilan.groupes} groupe(s), ${bilan.operations} opération(s) classée(s), dont ${bilan.replis} groupe(s) sans réponse lisible de l'IA` +
            (claude ? ` ; ${bilan.parClaude} groupe(s) classé(s) par Claude sur ${bilan.envoyesClaude} envoyé(s)` : ""),
        );
      };

      // 1. Claude, pour les familles permises. Tout lot qu'il ne classe pas rejoint la file locale.
      let claudeUtilisable = claude !== null;
      for (let i = 0; i < pourClaude.length; i += TAILLE_LOT_CLAUDE) {
        const lot = pourClaude.slice(i, i + TAILLE_LOT_CLAUDE);
        if (signal.aborted) {
          await journaliserPassage();
          return;
        }
        if (!claude || !claudeUtilisable) {
          locaux.push(...lot);
          continue;
        }
        const issue = await deciderLotClaude(claude, lot, ref);
        // Plafond atteint : rien n'est parti. Dans les autres cas, le lot a été envoyé (ou a pu l'être).
        if (!(issue.type === "repli" && issue.raison === "plafond")) bilan.envoyesClaude += lot.length;
        if (issue.type === "repli") {
          locaux.push(...lot);
          // Plafond ou panne : inutile d'insister dans ce passage. Refus ou réponse incomplète : propre à ce lot.
          if (issue.raison === "plafond" || issue.raison === "indisponible") claudeUtilisable = false;
          continue;
        }
        ajouter(await enregistrerDecisions(issue.decisions));
      }

      // 2. L'IA locale, pour tout le reste.
      let injoignable = false;
      for (let i = 0; i < locaux.length; i += TAILLE_LOT_IA) {
        if (signal.aborted) break;
        try {
          await attendreIaLibre(signal);
          const decisions = await deciderLot(ia, locaux.slice(i, i + TAILLE_LOT_IA), ref, signal);
          if (signal.aborted) break;
          ajouter(await enregistrerDecisions(decisions));
        } catch (e) {
          if (signal.aborted) break;
          if (!(e instanceof ErreurIaIndisponible)) throw e;
          injoignable = true;
          break;
        }
      }
      await journaliserPassage();
      if (injoignable && !signal.aborted) throw new Error(MESSAGE_CLASSEMENT_IA_INJOIGNABLE);
    },
  };
}

export const classementIa = creerTacheClassementIa();
