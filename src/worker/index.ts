// Point d'entrée du worker (processus séparé de l'appli web) : enregistre les tâches, rattrape celles en retard
// au démarrage puis chaque minute, et s'arrête proprement sur SIGTERM / SIGINT (jours rouges).
import { fermerDb } from "@/lib/db";
import { obtenirClientPaperless } from "@/lib/paperless/client";
import { arreterPlanificateur, demarrerTraitement, enregistrerTache, rattraperTachesEnRetard } from "@/worker/planificateur";
import { resumerErreur } from "@/lib/resume-erreur";
import { battement } from "@/worker/taches/battement";
import { classementIa } from "@/worker/taches/classement-ia";
import { creerTacheEnvoiPaperless, TOURS_PRODUCTION } from "@/worker/taches/envoi-paperless";
import { indexation } from "@/worker/taches/indexation";
import { synchroDrive } from "@/worker/taches/synchro-drive";
import { triMails } from "@/worker/taches/tri-mails";
import { releveMails } from "@/worker/taches/releve-mails";

const INTERVALLE_RATTRAPAGE_MS = 60_000;
const DELAI_ARRET_MS = 60_000;

/** Tâches planifiées connues du worker ; les blocs suivants ajoutent les leurs ici. */
const TACHES = [battement, releveMails, creerTacheEnvoiPaperless({ client: obtenirClientPaperless, tours: TOURS_PRODUCTION }), synchroDrive, triMails, indexation, classementIa];

async function rattraper(): Promise<void> {
  try {
    const noms = await rattraperTachesEnRetard(new Date());
    if (noms.length > 0) console.log(`[worker] mis en file : ${noms.join(", ")}`);
  } catch (e) {
    console.error(`[worker] rattrapage en échec : ${resumerErreur(e)}`);
  }
}

async function principal(): Promise<void> {
  for (const tache of TACHES) await enregistrerTache(tache);
  await demarrerTraitement();
  console.log("[worker] démarré");
  await rattraper();
  const minuteur = setInterval(() => void rattraper(), INTERVALLE_RATTRAPAGE_MS);

  let arretEnCours = false;
  const arreter = async (signal: NodeJS.Signals) => {
    if (arretEnCours) return;
    arretEnCours = true;
    console.log(`[worker] ${signal} reçu, arrêt en cours`);
    clearInterval(minuteur);
    await arreterPlanificateur({ graceful: true, timeout: DELAI_ARRET_MS });
    await fermerDb();
    console.log("[worker] arrêté");
    process.exit(0);
  };
  process.once("SIGTERM", (s) => void arreter(s));
  process.once("SIGINT", (s) => void arreter(s));
}

principal().catch(async (e: unknown) => {
  console.error(`[worker] démarrage impossible : ${resumerErreur(e)}`);
  await arreterPlanificateur({ graceful: false }).catch(() => {});
  await fermerDb().catch(() => {});
  process.exit(1);
});
