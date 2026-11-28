// Planificateur des tâches du worker (pg-boss 10, schéma « pgboss » de la même base) : enregistrement, rattrapage
// des tâches en retard après un arrêt (jours rouges), exécution avec reprise, arrêt propre.
//
// CONTRAT À RESPECTER PAR TOUTE TÂCHE (synchro bancaire, IMAP, Drive, analyses, envois…) :
// - Idempotente : une tâche peut être rejouée. Une exécution interrompue en cours (arrêt brutal, coupure de
//   courant, expiration) est relancée depuis le début ; une exécution réussie dont l'enregistrement de la
//   réussite a échoué l'est aussi. Rejouer ne doit jamais dupliquer d'effet (upsert ON CONFLICT, clés naturelles).
// - Transactionnelle : les écritures se font en une seule transaction, à la fin, pour qu'une exécution
//   interrompue ne laisse aucune écriture partielle.
// - Coopérative à l'arrêt : `ctx.signal` est déclenché dès la demande d'arrêt (SIGTERM/SIGINT) ; l'arrêt attend
//   au plus 60 s puis abandonne l'exécution, qui sera reprise au redémarrage.
// - Aucun envoi automatique au redémarrage : une tâche d'envoi doit vérifier elle-même qu'elle est légitime.
// - Une erreur levée est enregistrée (nom + message, tronqué) puis la tâche est reprise par pg-boss
//   (5 reprises, délai croissant) ; ne jamais mettre de secret ni de donnée personnelle dans un message d'erreur.
//
// Garanties : `derniere_reussite_at` n'avance qu'après la résolution de `executer()` ; une tâche n'a jamais plus
// d'un job en attente, en reprise ou en cours (vérification + politique de file « stately » + singletonKey = nom).
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import PgBoss from "pg-boss";
import { db } from "@/lib/db";
import { executionTache } from "@/lib/db/schema";
import { env } from "@/lib/env";
import { resumerErreur } from "@/worker/resume-erreur";

export type DefinitionTache = {
  nom: string;
  intervalleMinutes: number;
  executer: (ctx: { signal: AbortSignal }) => Promise<void>;
  /** Durée maximale d'une exécution ; au-delà (ou si le worker a été tué), le job est repris. Défaut : 15 min. */
  expirationSecondes?: number;
  /** Délai de base entre deux reprises après échec (doublé à chaque essai). Défaut : 30 s. */
  delaiRepriseSecondes?: number;
};

const SCHEMA_PGBOSS = "pgboss";
const NOMBRE_REPRISES = 5;
const EXPIRATION_DEFAUT_SECONDES = 15 * 60;
const DELAI_REPRISE_DEFAUT_SECONDES = 30;

const taches = new Map<string, DefinitionTache>();
let demarrage: Promise<PgBoss> | undefined;
let traitementActif = false;
let controleur = new AbortController();

/** Instance pg-boss démarrée à la première utilisation (crée ou met à jour le schéma pgboss). */
function obtenirBoss(): Promise<PgBoss> {
  demarrage ??= (async () => {
    const boss = new PgBoss({
      connectionString: env().DATABASE_URL,
      schema: SCHEMA_PGBOSS,
      application_name: "joliment-gere-worker",
      max: 4,
      schedule: false, // pas de cron pg-boss : le rattrapage par execution_tache suffit
      maintenanceIntervalSeconds: 60, // reprise des jobs expirés (worker tué) au plus 1 min après redémarrage
    });
    boss.on("error", (e: unknown) => console.error(`[worker] pg-boss : ${resumerErreur(e)}`));
    await boss.start();
    return boss;
  })();
  return demarrage;
}

function optionsFile(def: DefinitionTache): PgBoss.Queue {
  return {
    name: def.nom,
    policy: "stately",
    retryLimit: NOMBRE_REPRISES,
    retryBackoff: true,
    retryDelay: def.delaiRepriseSecondes ?? DELAI_REPRISE_DEFAUT_SECONDES,
    expireInSeconds: def.expirationSecondes ?? EXPIRATION_DEFAUT_SECONDES,
  };
}

/** Exécute une tâche puis enregistre sa réussite ; en cas d'échec, enregistre l'erreur et relance pour pg-boss. */
async function executerTache(def: DefinitionTache): Promise<void> {
  const signal = controleur.signal;
  try {
    await def.executer({ signal });
  } catch (e) {
    // Une interruption demandée par l'arrêt n'est pas une panne de la tâche.
    if (!signal.aborted) {
      const resume = resumerErreur(e);
      console.error(`[worker] tâche ${def.nom} en échec : ${resume}`);
      await db
        .update(executionTache)
        .set({ derniereErreur: resume, derniereErreurAt: sql`now()` })
        .where(eq(executionTache.nom, def.nom));
    }
    throw e;
  }
  await db
    .update(executionTache)
    .set({ derniereReussiteAt: sql`now()` })
    .where(eq(executionTache.nom, def.nom));
}

async function ecouter(boss: PgBoss, def: DefinitionTache): Promise<void> {
  // Un job à la fois ; le job ne porte aucune donnée : tout l'état utile est en base.
  await boss.work(def.nom, { batchSize: 1 }, () => executerTache(def));
}

/** Déclare une tâche : upsert de execution_tache (sa dernière réussite est conservée) et création de sa file. */
export async function enregistrerTache(def: DefinitionTache): Promise<void> {
  await db
    .insert(executionTache)
    .values({ nom: def.nom, intervalleMinutes: def.intervalleMinutes })
    .onConflictDoUpdate({ target: executionTache.nom, set: { intervalleMinutes: def.intervalleMinutes } });

  const boss = await obtenirBoss();
  // createQueue ne modifie pas une file existante : updateQueue aligne ses options sur la définition.
  await boss.createQueue(def.nom, optionsFile(def));
  await boss.updateQueue(def.nom, optionsFile(def));

  const dejaEcoutee = taches.has(def.nom);
  taches.set(def.nom, def);
  if (traitementActif && !dejaEcoutee) await ecouter(boss, def);
}

/** Met le worker au travail : chaque tâche enregistrée est exécutée dès qu'un job est en file. */
export async function demarrerTraitement(): Promise<void> {
  if (traitementActif) return;
  const boss = await obtenirBoss();
  for (const def of taches.values()) {
    await boss.createQueue(def.nom, optionsFile(def));
    await ecouter(boss, def);
  }
  traitementActif = true;
}

/** Vrai si la tâche a déjà un job en attente, en reprise ou en cours. */
async function aUnJobEnCours(nom: string): Promise<boolean> {
  const r = await db.execute(
    sql`select 1 from ${sql.identifier(SCHEMA_PGBOSS)}.job where name = ${nom} and state < 'completed' limit 1`,
  );
  return r.rows.length > 0;
}

/**
 * Met en file, une seule fois, chaque tâche enregistrée dont la dernière réussite est absente ou plus ancienne
 * que `maintenant - intervalle`. Renvoie les noms effectivement mis en file. Appelée au démarrage puis chaque minute.
 */
export async function rattraperTachesEnRetard(maintenant: Date): Promise<string[]> {
  const noms = [...taches.keys()];
  if (noms.length === 0) return [];
  const enRetard = await db
    .select({ nom: executionTache.nom })
    .from(executionTache)
    .where(
      and(
        inArray(executionTache.nom, noms),
        or(
          isNull(executionTache.derniereReussiteAt),
          sql`${executionTache.derniereReussiteAt} < ${maintenant.toISOString()}::timestamptz - ${executionTache.intervalleMinutes} * interval '1 minute'`,
        ),
      ),
    )
    .orderBy(asc(executionTache.nom));

  const boss = await obtenirBoss();
  const misEnFile: string[] = [];
  for (const { nom } of enRetard) {
    if (await aUnJobEnCours(nom)) continue;
    // En cas de course (deux rattrapages simultanés), la politique « stately » refuse le doublon : id null.
    const id = await boss.send(nom, {}, { singletonKey: nom });
    if (id) misEnFile.push(nom);
  }
  return misEnFile;
}

/**
 * Arrête le planificateur : le signal des tâches en cours est déclenché, puis pg-boss attend leur fin
 * (au plus `timeout`, défaut 60 s) ; les jobs encore actifs sont marqués en échec et seront repris.
 */
export async function arreterPlanificateur(options: { graceful?: boolean; timeout?: number } = {}): Promise<void> {
  const enCours = demarrage;
  if (!enCours) return;
  controleur.abort();
  try {
    const boss = await enCours;
    await boss.stop({ graceful: options.graceful ?? true, timeout: options.timeout ?? 60_000 });
  } catch (e) {
    console.error(`[worker] arrêt de pg-boss : ${resumerErreur(e)}`);
  } finally {
    demarrage = undefined;
    traitementActif = false;
    controleur = new AbortController();
  }
}
