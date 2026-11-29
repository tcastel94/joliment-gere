// Tâche « tri-mails » : classe les mails `a_classer` en foyer / écarté / à vérifier, par règles puis Ollama (voir
// src/lib/mails/tri.ts). Toutes les 5 min, en deux passes :
//  1. règles : TOUS les mails `a_classer` décidables sans IA (boîte du foyer, règles apprises) sont tranchés, même si
//     l'IA est en panne ;
//  2. IA : 100 mails au plus, `attendreIaLibre` avant chaque appel.
// Isolation par mail : chaque décision a sa transaction ; une erreur inattendue sur un mail, ou un délai dépassé
// d'Ollama sur ce mail, compte un essai (`essais_tri`) pour CE mail seulement ; au 3e essai le mail part dans
// « à vérifier » : aucun mail ne bloque la file. Une panne franche d'Ollama (connexion refusée, 5xx, modèle absent)
// ne compte AUCUN essai : une coupure du NAS ne pousse jamais de mail dans « à vérifier ». Un mail déjà tranché
// entre-temps (humain) n'est pas écrasé.
// IA indisponible (panne ou délai) : on n'appelle plus l'IA pour le reste du passage, puis la tâche échoue avec un
// message fixe (le passage est enregistré en échec, jamais en succès silencieux). Idempotente. Journaux : identifiant
// du mail seul.
import { and, asc, eq, sql } from "drizzle-orm";
import { configImap } from "@/lib/connecteurs/config";
import { db } from "@/lib/db";
import { mail, regleTri } from "@/lib/db/schema";
import { ErreurIaIndisponible, obtenirClientIa, type ClientIa } from "@/lib/ia/ollama";
import { attendreIaLibre } from "@/lib/ia/priorite";
import { appliquerDecision, classerMail, decisionParRegles, type DecisionTri } from "@/lib/mails/tri";
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_TRI_MAILS = "tri-mails";
export const INTERVALLE_TRI_MAILS_MINUTES = 5;
// Sans réflexion, un classement prend environ 1 s : 300 mails tiennent dans l'expiration (30 min, voir plus bas).
const MAILS_IA_MAX_PAR_PASSAGE = 300;
export const ESSAIS_TRI_MAX = 3;
export const MESSAGE_IA_INJOIGNABLE = "Ollama injoignable : tri reporté";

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

/** Compte un essai échoué pour ce mail ; au 3e, il part dans « à vérifier » (statut_par vide : ni règle, ni IA). */
async function noterEssai(id: string): Promise<void> {
  try {
    await db
      .update(mail)
      .set({
        essaisTri: sql`${mail.essaisTri} + 1`,
        statut: sql`case when ${mail.essaisTri} + 1 >= ${ESSAIS_TRI_MAX} then 'a_verifier' else ${mail.statut} end`,
        statutPar: sql`case when ${mail.essaisTri} + 1 >= ${ESSAIS_TRI_MAX} then null else ${mail.statutPar} end`,
        erreur: sql`case when ${mail.essaisTri} + 1 >= ${ESSAIS_TRI_MAX} then 'Tri automatique impossible.' else ${mail.erreur} end`,
        majAt: sql`now()`,
      })
      .where(and(eq(mail.id, id), eq(mail.statut, "a_classer")));
  } catch {
    console.error(`[tri-mails] essai non enregistré pour le mail ${id}`);
  }
}

/** Écrit la décision dans sa propre transaction, sauf si le mail n'est plus `a_classer`. */
async function enregistrer(id: string, d: DecisionTri): Promise<void> {
  await db.transaction(async (tx) => {
    const [courant] = await tx.select({ statut: mail.statut }).from(mail).where(eq(mail.id, id)).for("update");
    if (courant?.statut !== "a_classer") return;
    if (d.statut === "a_verifier") {
      await tx.update(mail).set({ statut: "a_verifier", statutPar: "ia", majAt: sql`now()` }).where(eq(mail.id, id));
    } else {
      await appliquerDecision(id, d.statut, d.par, tx);
    }
  });
}

export function creerTacheTriMails(opts: { ia?: () => ClientIa } = {}): DefinitionTache {
  return {
    nom: NOM_TRI_MAILS,
    intervalleMinutes: INTERVALLE_TRI_MAILS_MINUTES,
    expirationSecondes: 30 * 60,
    async executer({ signal }) {
      const regles = await db.select().from(regleTri);
      const boite = (await configImap())?.utilisateur ?? null;

      // Passe 1 : règles, sur tous les mails à classer (colonne légère).
      const tous = await db.select({ id: mail.id, expediteur: mail.expediteur }).from(mail).where(eq(mail.statut, "a_classer")).orderBy(asc(mail.creeAt));
      for (const m of tous) {
        if (signal.aborted) return;
        const d = decisionParRegles(m.expediteur, regles, boite);
        if (!d) continue;
        try {
          await enregistrer(m.id, d);
        } catch {
          console.error(`[tri-mails] décision en échec pour le mail ${m.id}`);
          await noterEssai(m.id);
        }
      }

      // Passe 2 : IA, pour ce que les règles n'ont pas tranché.
      const restants = await db
        .select()
        .from(mail)
        .where(eq(mail.statut, "a_classer"))
        .orderBy(asc(mail.creeAt))
        .limit(MAILS_IA_MAX_PAR_PASSAGE);
      if (restants.length === 0) return;
      const ia = avecPriorite((opts.ia ?? obtenirClientIa)(), signal);
      let iaInjoignable = false;
      for (const m of restants) {
        if (signal.aborted) return;
        if (iaInjoignable) break;
        try {
          const d = await classerMail(
            { expediteur: m.expediteur, objet: m.objet, texte: m.texte, entetes: m.entetes ?? { listUnsubscribe: false, precedence: null } },
            regles,
            ia,
            boite,
            signal,
          );
          if (signal.aborted) return;
          await enregistrer(m.id, d);
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof ErreurIaIndisponible) {
            iaInjoignable = true;
            // Seul un délai dépassé peut venir du mail lui-même (texte qui fait toujours expirer Ollama) : on lui compte
            // un essai. Connexion refusée, 5xx ou configuration : Ollama est en cause, aucun essai pour le mail.
            if (e.delai) await noterEssai(m.id);
          } else {
            console.error(`[tri-mails] tri en échec pour le mail ${m.id}`);
            await noterEssai(m.id);
          }
        }
      }
      if (iaInjoignable) throw new Error(MESSAGE_IA_INJOIGNABLE);
    },
  };
}

export const triMails = creerTacheTriMails();
