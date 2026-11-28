// Tests d'intégration du planificateur : mise en file des tâches en retard (une seule fois) et reprise d'une tâche interrompue.
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, test } from "vitest";
import { db } from "@/lib/db";
import { executionTache } from "@/lib/db/schema";
import {
  arreterPlanificateur,
  demarrerTraitement,
  enregistrerTache,
  rattraperTachesEnRetard,
} from "@/worker/planificateur";

/** Attend qu'une condition devienne vraie (sondage toutes les 200 ms), sinon échoue après `delaiMs`. */
async function attendre(condition: () => Promise<boolean> | boolean, delaiMs = 20_000): Promise<void> {
  const fin = Date.now() + delaiMs;
  while (!(await condition())) {
    if (Date.now() > fin) throw new Error("condition non atteinte dans le délai");
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function nombreDeJobs(nom: string): Promise<number> {
  const r = await db.execute<{ n: number }>(sql`select count(*)::int as n from pgboss.job where name = ${nom}`);
  return r.rows[0]?.n ?? 0;
}

beforeEach(async () => {
  await arreterPlanificateur({ graceful: false });
  await db.delete(executionTache);
  await db.execute(sql`drop schema if exists pgboss cascade`);
});

afterAll(async () => {
  await arreterPlanificateur({ graceful: false });
});

test("tâche jamais exécutée → mise en file", async () => {
  await enregistrerTache({ nom: "t1", intervalleMinutes: 60, executer: async () => {} });
  expect(await rattraperTachesEnRetard(new Date())).toEqual(["t1"]);
});

test("tâche réussie récemment → pas mise en file", async () => {
  await enregistrerTache({ nom: "t1", intervalleMinutes: 60, executer: async () => {} });
  const maintenant = new Date();
  await db
    .update(executionTache)
    .set({ derniereReussiteAt: new Date(maintenant.getTime() - 30 * 60_000) })
    .where(eq(executionTache.nom, "t1"));
  expect(await rattraperTachesEnRetard(maintenant)).toEqual([]);
  expect(await nombreDeJobs("t1")).toBe(0);
});

test("après 26 h éteint, une tâche en retard n'est mise en file qu'une fois", async () => {
  await enregistrerTache({ nom: "t1", intervalleMinutes: 60, executer: async () => {} });
  const maintenant = new Date();
  await db
    .update(executionTache)
    .set({ derniereReussiteAt: new Date(maintenant.getTime() - 26 * 3_600_000) })
    .where(eq(executionTache.nom, "t1"));

  const appels = [
    await rattraperTachesEnRetard(maintenant),
    await rattraperTachesEnRetard(maintenant),
    await rattraperTachesEnRetard(maintenant),
  ];
  expect(appels).toEqual([["t1"], [], []]);
  expect(await nombreDeJobs("t1")).toBe(1);
});

test("réenregistrer une tâche conserve sa dernière réussite (upsert)", async () => {
  await enregistrerTache({ nom: "t1", intervalleMinutes: 60, executer: async () => {} });
  const reussite = new Date("2026-11-27T10:00:00Z");
  await db.update(executionTache).set({ derniereReussiteAt: reussite }).where(eq(executionTache.nom, "t1"));
  await enregistrerTache({ nom: "t1", intervalleMinutes: 30, executer: async () => {} });
  const [ligne] = await db.select().from(executionTache).where(eq(executionTache.nom, "t1"));
  expect(ligne?.intervalleMinutes).toBe(30);
  expect(ligne?.derniereReussiteAt?.toISOString()).toBe(reussite.toISOString());
});

test("échec → dernière erreur enregistrée, puis réussite à la reprise", async () => {
  let essais = 0;
  await enregistrerTache({
    nom: "t_echec",
    intervalleMinutes: 60,
    delaiRepriseSecondes: 1,
    executer: async () => {
      essais++;
      if (essais === 1) throw new TypeError("panne simulée");
    },
  });
  await demarrerTraitement();
  expect(await rattraperTachesEnRetard(new Date())).toEqual(["t_echec"]);

  const lire = async () => (await db.select().from(executionTache).where(eq(executionTache.nom, "t_echec")))[0];
  await attendre(async () => (await lire())?.derniereReussiteAt != null);
  const ligne = await lire();
  expect(essais).toBe(2);
  expect(ligne?.derniereErreur).toBe("TypeError: panne simulée");
  expect(ligne?.derniereErreurAt).toBeInstanceOf(Date);
});

test("exécution expirée : jamais deux exécutions simultanées, et aucune réussite enregistrée pour elle", async () => {
  let executions = 0;
  let simultanees = 0;
  let maxSimultanees = 0;
  let premiereTerminee = false;
  let signalPremiere: AbortSignal | undefined;
  let ouvrir: () => void = () => {};
  const porte = new Promise<void>((r) => (ouvrir = r));

  await enregistrerTache({
    nom: "t_expiree",
    intervalleMinutes: 60,
    expirationSecondes: 2,
    delaiRepriseSecondes: 1,
    executer: async ({ signal }) => {
      executions++;
      simultanees++;
      maxSimultanees = Math.max(maxSimultanees, simultanees);
      try {
        if (executions === 1) {
          // Tâche peu coopérative : ignore son signal et rend la main normalement après ~4 s.
          signalPremiere = signal;
          await new Promise((r) => setTimeout(r, 4_000));
          premiereTerminee = true;
        } else {
          await porte; // les exécutions suivantes attendent le feu vert du test
        }
      } finally {
        simultanees--;
      }
    },
  });

  const lire = async () => (await db.select().from(executionTache).where(eq(executionTache.nom, "t_expiree")))[0];
  await demarrerTraitement();
  expect(await rattraperTachesEnRetard(new Date())).toEqual(["t_expiree"]);

  await attendre(() => premiereTerminee);
  await new Promise((r) => setTimeout(r, 300)); // laisse passer une éventuelle écriture de réussite
  expect(signalPremiere?.aborted).toBe(true);
  const apresExpiration = await lire();
  expect(apresExpiration?.derniereReussiteAt).toBeNull();
  expect(apresExpiration?.derniereErreur).toBe("ExpirationTache: durée maximale de 2 s dépassée");

  // La reprise ne démarre qu'une fois l'exécution expirée terminée ; elle seule peut réussir.
  await attendre(() => executions >= 2);
  ouvrir();
  await attendre(async () => (await lire())?.derniereReussiteAt != null);
  expect(maxSimultanees).toBe(1);
  expect(executions).toBe(2);
});

test("tâche coopérative interrompue qui rend la main sans erreur → pas de réussite", async () => {
  let executions = 0;
  await enregistrerTache({
    nom: "t_cooperative",
    intervalleMinutes: 60,
    expirationSecondes: 2,
    delaiRepriseSecondes: 30, // la reprise ne doit pas survenir pendant le test
    executer: async ({ signal }) => {
      executions++;
      await new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));
    },
  });
  await demarrerTraitement();
  expect(await rattraperTachesEnRetard(new Date())).toEqual(["t_cooperative"]);

  const lire = async () => (await db.select().from(executionTache).where(eq(executionTache.nom, "t_cooperative")))[0];
  await attendre(async () => (await lire())?.derniereErreur != null);
  expect((await lire())?.derniereReussiteAt).toBeNull();
  expect(executions).toBe(1);
});

test("tâche tuée en cours est rejouée une fois", async () => {
  await db.execute(sql`create table if not exists compteur_test (id int primary key, valeur int not null)`);
  await db.execute(sql`insert into compteur_test values (1, 0) on conflict (id) do update set valeur = 0`);

  let executions = 0;
  await enregistrerTache({
    nom: "t_tuee",
    intervalleMinutes: 60,
    delaiRepriseSecondes: 1,
    executer: async () => {
      executions++;
      // Première exécution : le processus « meurt » pendant l'attente, l'écriture finale n'a jamais lieu.
      if (executions === 1) await new Promise<never>(() => {});
      // Écriture unique, transactionnelle, en fin de tâche.
      await db.transaction(async (tx) => {
        await tx.execute(sql`update compteur_test set valeur = valeur + 1 where id = 1`);
      });
    },
  });

  await demarrerTraitement();
  expect(await rattraperTachesEnRetard(new Date())).toEqual(["t_tuee"]);
  await attendre(() => executions === 1);

  // Arrêt brutal pendant l'attente, puis redémarrage du worker.
  await arreterPlanificateur({ graceful: false });
  await demarrerTraitement();
  expect(await rattraperTachesEnRetard(new Date())).toEqual([]); // déjà en reprise : pas de doublon

  const lire = async () => (await db.select().from(executionTache).where(eq(executionTache.nom, "t_tuee")))[0];
  await attendre(async () => (await lire())?.derniereReussiteAt != null);
  // Laisse au worker l'occasion d'une éventuelle exécution en trop.
  await new Promise((r) => setTimeout(r, 3_000));

  const compteur = await db.execute<{ valeur: number }>(sql`select valeur from compteur_test where id = 1`);
  expect(compteur.rows[0]?.valeur).toBe(1);
  expect(executions).toBe(2);
  expect(await rattraperTachesEnRetard(new Date())).toEqual([]);
});
