// Tâche « tri-mails » : classe les mails `a_classer` (100 au plus par passage, toutes les 5 min) en foyer / écarté /
// à vérifier, par règles puis Ollama (voir src/lib/mails/tri.ts). Chaque décision a sa propre transaction ; un mail
// déjà tranché entre-temps (par un humain) n'est pas écrasé. `attendreIaLibre` précède chaque appel à l'IA (jamais un
// mail décidé par règle). IA indisponible : le passage s'arrête, les mails restent `a_classer` et seront repris au
// passage suivant. Idempotente. Aucun contenu de mail dans les journaux.
import { asc, eq, sql } from "drizzle-orm";
import { configImap } from "@/lib/connecteurs/config";
import { db } from "@/lib/db";
import { mail, regleTri } from "@/lib/db/schema";
import { attendreIaLibre } from "@/lib/ia/priorite";
import { ErreurIaIndisponible, obtenirClientIa, type ClientIa } from "@/lib/ia/ollama";
import { appliquerDecision, classerMail } from "@/lib/mails/tri";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_TRI_MAILS = "tri-mails";
export const INTERVALLE_TRI_MAILS_MINUTES = 5;
const MAILS_MAX_PAR_PASSAGE = 100;

/** Rend le client IA poli : il attend que la carte graphique soit libre avant chaque appel. */
function avecPriorite(ia: ClientIa, signal: AbortSignal): ClientIa {
  return {
    incorporer: (textes, s) => ia.incorporer(textes, s),
    async discuterJson(p) {
      await attendreIaLibre(signal);
      return ia.discuterJson(p);
    },
  };
}

export function creerTacheTriMails(opts: { ia?: () => ClientIa } = {}): DefinitionTache {
  return {
    nom: NOM_TRI_MAILS,
    intervalleMinutes: INTERVALLE_TRI_MAILS_MINUTES,
    async executer({ signal }) {
      const mails = await db
        .select()
        .from(mail)
        .where(eq(mail.statut, "a_classer"))
        .orderBy(asc(mail.creeAt))
        .limit(MAILS_MAX_PAR_PASSAGE);
      if (mails.length === 0) return;
      const regles = await db.select().from(regleTri);
      const boite = (await configImap())?.utilisateur ?? null;
      const ia = avecPriorite((opts.ia ?? obtenirClientIa)(), signal);

      for (const m of mails) {
        if (signal.aborted) return;
        let decision;
        try {
          decision = await classerMail(
            { expediteur: m.expediteur, objet: m.objet, texte: m.texte, entetes: m.entetes ?? { listUnsubscribe: false, precedence: null } },
            regles,
            ia,
            boite,
            signal,
          );
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof ErreurIaIndisponible) {
            console.warn("[tri-mails] IA indisponible : passage interrompu, les mails restent à classer");
            return;
          }
          throw e;
        }
        if (signal.aborted) return;
        await db.transaction(async (tx) => {
          const [courant] = await tx.select({ statut: mail.statut }).from(mail).where(eq(mail.id, m.id)).for("update");
          if (courant?.statut !== "a_classer") return; // tranché entre-temps (humain) : on n'écrase pas
          if (decision.statut === "a_verifier") {
            await tx.update(mail).set({ statut: "a_verifier", statutPar: "ia", majAt: sql`now()` }).where(eq(mail.id, m.id));
          } else {
            await appliquerDecision(m.id, decision.statut, decision.par, tx);
          }
        });
      }
    },
  };
}

export const triMails = creerTacheTriMails();
