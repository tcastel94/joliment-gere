# Joliment Géré — Bloc 0 : Socle — Plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** Une appli Next.js vide mais **prête pour la production** : deux comptes (Jeff, Morgane), interface PC/téléphone installable, base PostgreSQL, tâches de fond avec rattrapage après arrêt, secrets chiffrés, journal d'audit inaltérable, sauvegardes chiffrées restaurables, déploiement Podman sur clawhost accessible via Tailscale en HTTPS.

**Architecture :** Un seul dépôt pnpm contenant l'appli Next.js 15 (App Router, sortie `standalone`) et un *worker* Node séparé (même code partagé dans `src/lib`). PostgreSQL 16 sert à la fois de base de l'appli et de file de tâches (pg-boss). En production : trois conteneurs Podman rootless (quadlets systemd) sous l'utilisateur dédié `joliment` sur clawhost ; l'appli écoute uniquement sur `127.0.0.1:3000`, exposée au tailnet par `tailscale serve` ; sauvegardes chiffrées `age` vers le partage NAS.

**Tech Stack :** Node 22 LTS, pnpm, Next.js 15, TypeScript strict, Tailwind CSS v4 + shadcn/ui, Drizzle ORM + drizzle-kit, PostgreSQL 16, pg-boss 10, @node-rs/argon2, zod, date-fns + @date-fns/tz, tsup, Vitest, Playwright, Podman (quadlets), Tailscale, age, bats-core, shellcheck.

**Spec :** `docs/superpowers/specs/2026-11-28-joliment-gere-design.md` (§3, §5, §9, §10, §11 bloc 0)

**Suite :** Blocs 1 à 6 = un plan chacun, écrit après la recette de ce bloc.

## Global Constraints

- Gestionnaire de paquets : **pnpm exclusivement** (`packageManager` figé dans `package.json`).
- ORM : **Drizzle** (jamais Prisma). Migrations `drizzle-kit generate` + `drizzle-kit migrate`, versionnées dans `drizzle/`.
- **Toutes les colonnes date/heure en `timestamptz`** (`timestamp({ withTimezone: true })`). Affichage en `Europe/Paris`.
- **Montants en centimes (entier)** dans la base et le code ; jamais de flottant pour de l'argent.
- Écritures idempotentes en **upsert `ON CONFLICT`**.
- Appels HTTP avec **`fetch` natif** (pas d'axios).
- Interface **en français**, sans jargon ; **thème clair et sombre au choix de chaque utilisateur**, accent **`#4A9EFF`**.
- Nom affiché **« Joliment Géré »** ; accroche de connexion **« Tout est joliment géré chez nous »** ; dépôt `joliment-gere`.
- Exactement **deux comptes, mêmes droits** (Jeff, Morgane). Pas de rôle admin dans l'UI.
- L'appli n'écoute **que sur `127.0.0.1`** ; accès distant **uniquement via Tailscale** (aucun port ouvert sur la box).
- **Aucun secret ni adresse mail réelle dans le dépôt** ; fichier d'environnement en `0600` ; secrets applicatifs chiffrés AES-256-GCM en base. Les tests utilisent uniquement des adresses `@exemple.test`.
- **Jours rouges : tout est éteint** → arrêt/redémarrage propres, rattrapage automatique, aucun envoi automatique au redémarrage.
- Code **complet et commenté** (en-tête de fichier : rôle du fichier) ; scripts Bash : `#!/usr/bin/env bash`, `set -euo pipefail`, en-tête `@author : Jeff Pomponne`, **shellcheck sans avertissement** ; éditeur `vi` dans les exemples de doc.
- Commande de vérification unique **`pnpm verifier`** = lint + typecheck + tests unitaires/intégration ; doit passer à la fin de chaque tâche.

## Review Focus

1. **Arrêt brutal pendant une tâche** (jour rouge, coupure) : au redémarrage la tâche est rejouée une seule fois, sans écriture partielle → test Tâche 9 « tâche tuée en cours est rejouée une fois ».
2. **Changement d'heure** (fin mars / fin octobre) : débuts de mois et affichage justes en heure de Paris → tests DST Tâche 3.
3. **Montants saisis « à la française »** (`1 234,56 €`, espaces insécables, signe moins, point décimal) : conversion exacte en centimes, refus net des saisies ambiguës → Tâche 3.
4. **Plusieurs appareils et redémarrage serveur** : session conservée sur le téléphone après redémarrage, « se déconnecter partout » coupe tous les appareils → Tâche 6.
5. **Partage NAS non monté ou plein** : la sauvegarde échoue bruyamment (code ≠ 0, message clair) et n'écrit **rien** en local → test bats Tâche 11.

---

## Structure des fichiers (Bloc 0)

```
joliment-gere/
├── package.json · pnpm-lock.yaml · tsconfig.json · next.config.ts · eslint.config.mjs
├── vitest.config.ts · playwright.config.ts · drizzle.config.ts · compose.dev.yaml · .env.exemple
├── drizzle/                         # migrations générées + 0001_audit_inalterable.sql (manuelle)
├── public/ sw.js · hors-ligne.html · icones/ (192, 512, maskable)
├── src/
│   ├── app/
│   │   ├── layout.tsx · globals.css · manifest.ts
│   │   ├── connexion/page.tsx
│   │   ├── (app)/layout.tsx · (app)/page.tsx · (app)/reglages/page.tsx
│   │   └── api/sante/route.ts
│   ├── components/ navigation.tsx · selecteur-theme.tsx · enregistrer-sw.tsx · ui/ (shadcn)
│   ├── lib/
│   │   ├── env.ts · montants.ts · dates.ts · secrets.ts · audit.ts
│   │   ├── db/index.ts · db/schema/{utilisateurs,sessions,audit,secrets,taches,index}.ts
│   │   └── auth/{motdepasse,sessions,verrouillage,actions}.ts
│   ├── middleware.ts
│   └── worker/ index.ts · planificateur.ts · taches/battement.ts
├── scripts/ creer-utilisateur.ts
├── deploy/
│   ├── Containerfile · env/joliment.env.exemple
│   ├── quadlets/ joliment.network · joliment-db.container · joliment-app.container · joliment-worker.container
│   ├── scripts/ jg-demarrer.sh · jg-arreter.sh · jg-tailscale.sh · jg-sauvegarde.sh · jg-restauration-test.sh
│   └── systemd/ jg-sauvegarde.{service,timer} · jg-restauration-test.{service,timer}
├── docs/ exploitation.md · recette/bloc-0.md
└── tests/ unit/ · integration/ · e2e/ · bats/
```

---

### Task 1 : Initialisation du dépôt et chaîne de vérification

**Files :**
- Create : `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `src/app/layout.tsx`, `src/app/globals.css`, `src/app/connexion/page.tsx` (provisoire), `.gitignore`, `README.md`
- Test : `tests/e2e/fumee.spec.ts`

**Interfaces :**
- Produces : scripts pnpm `dev`, `build`, `start`, `lint`, `typecheck`, `test` (Vitest), `test:e2e` (Playwright), `verifier` (= `lint && typecheck && test`).

- [ ] **Step 1 : Créer le projet** — `pnpm create next-app@15 joliment-gere --ts --app --tailwind --eslint --src-dir --import-alias "@/*"` ; fixer `packageManager` et `"engines": { "node": ">=22" }` ; `next.config.ts` : `output: "standalone"`, `poweredByHeader: false` ; `tsconfig.json` : `"strict": true`, `"noUncheckedIndexedAccess": true`.
- [ ] **Step 2 : Outils de test** — `pnpm add -D vitest @vitest/coverage-v8 @playwright/test` puis `pnpm exec playwright install chromium`. `playwright.config.ts` : projets `pc` (1440×900) et `telephone` (`devices["Pixel 7"]`), `webServer: pnpm build && pnpm start`.
- [ ] **Step 3 : Test de fumée**

```ts
// tests/e2e/fumee.spec.ts
test("la page de connexion affiche le nom et l'accroche", async ({ page }) => {
  await page.goto("/connexion");
  await expect(page.getByRole("heading", { name: "Joliment Géré" })).toBeVisible();
  await expect(page.getByText("Tout est joliment géré chez nous")).toBeVisible();
});
```

- [ ] **Step 4 : Lancer → échec attendu** — `pnpm test:e2e` → FAIL (titre absent).
- [ ] **Step 5 : Page provisoire** `src/app/connexion/page.tsx` : `<h1>Joliment Géré</h1>` + accroche ; `<html lang="fr">` dans `layout.tsx`.
- [ ] **Step 6 : Vérifier** — `pnpm test:e2e` → PASS (2 projets) ; `pnpm verifier` → PASS.
- [ ] **Step 7 : Commit** — `git init && git add -A && git commit -m "chore: initialise Joliment Géré (Next 15, pnpm, tests)"` ; pousser sur Forgejo (`192.168.2.3:3110`, dépôt `joliment-gere`).

---

### Task 2 : Base de données, conventions et garde-fous

**Files :**
- Create : `compose.dev.yaml`, `.env.exemple`, `drizzle.config.ts`, `src/lib/env.ts`, `src/lib/db/index.ts`, `src/lib/db/schema/{utilisateurs,sessions,audit,secrets,taches,index}.ts`
- Test : `tests/integration/conventions-base.test.ts`, `tests/integration/setup.ts`

**Interfaces :**
- Produces :
  - `chargerEnv(source = process.env): Env` (zod) — variables `DATABASE_URL`, `JG_CLE_MAITRE` (32 octets base64), `JG_URL_PUBLIQUE`, `NODE_ENV` ; lève une erreur qui **liste** les variables manquantes/invalides. `env` = résultat chargé au démarrage.
  - `db` (Drizzle `node-postgres`), `fermerDb(): Promise<void>`.
  - Tables :
    - `utilisateur(id uuid pk default gen_random_uuid(), email text unique not null /* minuscules */, nom_affiche text not null, hash_mdp text not null, theme text not null default 'systeme' check in ('clair','sombre','systeme'), echecs_consecutifs int not null default 0, verrouille_jusqua timestamptz null, cree_at timestamptz not null default now(), maj_at timestamptz not null default now())`
    - `session(id text pk /* sha256 hex du jeton */, utilisateur_id uuid not null fk → utilisateur on delete cascade, appareil text not null, cree_at timestamptz not null default now(), derniere_activite_at timestamptz not null default now(), expire_at timestamptz not null)`
    - `journal_audit(id bigserial pk, cree_at timestamptz not null default now(), utilisateur_id uuid null, action text not null, cible text null, details jsonb not null default '{}')`
    - `secret(nom text pk, valeur_chiffree text not null, maj_at timestamptz not null default now())`
    - `execution_tache(nom text pk, intervalle_minutes int not null, derniere_reussite_at timestamptz null, derniere_erreur text null, derniere_erreur_at timestamptz null)`
  - `tests/integration/setup.ts` : migre `DATABASE_URL_TEST` (schéma recréé à chaque fichier de test).

- [ ] **Step 1 : Environnement de dev** — `compose.dev.yaml` (podman-compose) : `postgres:16` sur `127.0.0.1:5433` (dev) et `127.0.0.1:5434` (test, tmpfs). `.env.exemple` documente chaque variable (`openssl rand -base64 32` pour la clé).
- [ ] **Step 2 : Tests**

```ts
// tests/integration/conventions-base.test.ts
test("aucune colonne timestamp sans fuseau", async () => {
  const r = await db.execute(sql`select table_name, column_name from information_schema.columns
    where table_schema='public' and data_type='timestamp without time zone'`);
  expect(r.rows).toEqual([]);
});
test("aucune colonne en flottant ou numeric", async () => {
  const r = await db.execute(sql`select table_name, column_name from information_schema.columns
    where table_schema='public' and data_type in ('real','double precision','numeric')`);
  expect(r.rows).toEqual([]);
});
test("chargerEnv refuse une clé maître absente", () => {
  expect(() => chargerEnv({ DATABASE_URL: "postgres://x" })).toThrow(/JG_CLE_MAITRE/);
});
```

- [ ] **Step 3 : Lancer → échec attendu** (modules absents).
- [ ] **Step 4 : Implémenter** `env.ts`, `db/index.ts`, schémas ; `pnpm drizzle-kit generate`.
- [ ] **Step 5 : Vérifier** — `podman-compose -f compose.dev.yaml up -d && pnpm drizzle-kit migrate && pnpm test` → PASS.
- [ ] **Step 6 : Commit** — `feat(db): schéma socle, conventions timestamptz/centimes`.

---

### Task 3 : Montants (centimes) et dates (Europe/Paris)

**Files :**
- Create : `src/lib/montants.ts`, `src/lib/dates.ts`
- Test : `tests/unit/montants.test.ts`, `tests/unit/dates.test.ts`

**Interfaces :**
- Produces :
  - `class ErreurMontant extends Error`
  - `parserEuros(texte: string): number` → centimes (entier). Accepte espaces normaux, U+00A0, U+202F, symbole `€`, virgule **ou** point décimal (max 2 décimales), signe `-`. Lève `ErreurMontant` sinon.
  - `formaterEuros(centimes: number): string` → `Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR"})` ; lève si non entier.
  - `debutMoisParis(instant: Date): Date` → instant UTC du 1er du mois à 00:00 heure de Paris.
  - `formaterDateParis(instant: Date): string` → `jj/mm/aaaa` ; `formaterDateHeureParis(instant: Date): string` → `jj/mm/aaaa hh:mm`.

- [ ] **Step 1 : Tests**

```ts
// tests/unit/montants.test.ts
test.each([
  ["1 234,56 €", 123456], ["1 234,56 €", 123456], ["-12,5", -1250],
  ["1234.56", 123456], ["12", 1200], ["0,07", 7],
])("parserEuros(%s) = %i", (t, c) => expect(parserEuros(t)).toBe(c));
test.each(["", "abc", "1,2,3", "12,345", "1.234,56", "--5"])("parserEuros refuse %s", (t) =>
  expect(() => parserEuros(t)).toThrow(ErreurMontant));
test("formaterEuros", () => {
  expect(formaterEuros(123456)).toBe("1 234,56 €");
  expect(formaterEuros(-1250)).toBe("-12,50 €");
  expect(() => formaterEuros(12.5)).toThrow();
});
test("aller-retour exact", () => {
  for (const c of [0, 1, 99, 100, 123456, -98765]) expect(parserEuros(formaterEuros(c))).toBe(c);
});
// tests/unit/dates.test.ts
test("début de mois en heure d'hiver", () =>
  expect(debutMoisParis(new Date("2027-03-15T12:00:00Z")).toISOString()).toBe("2027-02-28T23:00:00.000Z"));
test("début de mois après passage à l'heure d'été", () =>
  expect(debutMoisParis(new Date("2027-04-10T12:00:00Z")).toISOString()).toBe("2027-03-31T22:00:00.000Z"));
test("nuit du changement d'heure d'octobre", () =>
  expect(formaterDateHeureParis(new Date("2026-10-25T01:30:00Z"))).toBe("25/10/2026 02:30"));
```

- [ ] **Step 2 : Lancer → échec attendu.**
- [ ] **Step 3 : Implémenter** — `montants.ts` : normalisation puis expression régulière stricte, conversion par entiers (jamais `parseFloat × 100`) ; `dates.ts` : `TZDate` de `@date-fns/tz`, zone `"Europe/Paris"`.
- [ ] **Step 4 : Vérifier → PASS** ; **Step 5 : Commit** — `feat(lib): montants en centimes et dates Europe/Paris`.

---

### Task 4 : Secrets chiffrés

**Files :**
- Create : `src/lib/secrets.ts`
- Test : `tests/unit/secrets-chiffrement.test.ts`, `tests/integration/secrets.test.ts`

**Interfaces :**
- Consumes : `env.JG_CLE_MAITRE`, table `secret`.
- Produces :
  - `class ErreurSecret extends Error`
  - `chiffrer(clair: string, cle: Buffer): string` → base64(`iv[12] ‖ tag[16] ‖ chiffré`), AES-256-GCM, IV aléatoire.
  - `dechiffrer(paquet: string, cle: Buffer): string` → lève `ErreurSecret` si altéré ou mauvaise clé.
  - `enregistrerSecret(nom: string, valeur: string): Promise<void>` (upsert `ON CONFLICT (nom) DO UPDATE`) ; `lireSecret(nom: string): Promise<string | null>`.

- [ ] **Step 1 : Tests**

```ts
test("aller-retour", () => expect(dechiffrer(chiffrer("mdp-app", cle), cle)).toBe("mdp-app"));
test("IV aléatoire", () => expect(chiffrer("x", cle)).not.toBe(chiffrer("x", cle)));
test("paquet altéré refusé", () => {
  const p = Buffer.from(chiffrer("x", cle), "base64"); p[p.length - 1]! ^= 1;
  expect(() => dechiffrer(p.toString("base64"), cle)).toThrow(ErreurSecret);
});
test("mauvaise clé refusée", () => expect(() => dechiffrer(chiffrer("x", cle), autreCle)).toThrow(ErreurSecret));
// intégration
test("la valeur stockée n'est jamais en clair", async () => {
  await enregistrerSecret("imap.boite-foyer", "abcd efgh");
  const [l] = await db.select().from(secret);
  expect(l!.valeurChiffree).not.toContain("abcd");
  expect(await lireSecret("imap.boite-foyer")).toBe("abcd efgh");
});
```

- [ ] **Step 2 : Lancer → échec** ; **Step 3 : Implémenter** (`node:crypto`, `aes-256-gcm`) ; **Step 4 : Vérifier → PASS** ; **Step 5 : Commit** — `feat(lib): secrets chiffrés AES-256-GCM`.

---

### Task 5 : Journal d'audit inaltérable

**Files :**
- Create : `src/lib/audit.ts`, `drizzle/0001_audit_inalterable.sql` (migration manuelle référencée dans le journal drizzle)
- Test : `tests/integration/audit.test.ts`

**Interfaces :**
- Produces : `journaliser(e: { utilisateurId: string | null; action: string; cible?: string; details?: Record<string, unknown> }): Promise<void>` ; actions du bloc 0 : `connexion.reussie`, `connexion.echec`, `connexion.verrouillee`, `deconnexion`, `deconnexion.partout`, `theme.modifie`.

- [ ] **Step 1 : Tests**

```ts
test("une entrée est écrite", async () => {
  await journaliser({ utilisateurId: null, action: "connexion.echec", details: { email: "a@exemple.test" } });
  expect((await db.select().from(journalAudit)).length).toBe(1);
});
test("modification et suppression interdites", async () => {
  await journaliser({ utilisateurId: null, action: "test" });
  await expect(db.execute(sql`update journal_audit set action='x'`)).rejects.toThrow(/inaltérable/);
  await expect(db.execute(sql`delete from journal_audit`)).rejects.toThrow(/inaltérable/);
});
test("aucun mot de passe dans les détails", async () => {
  await expect(journaliser({ utilisateurId: null, action: "t", details: { motDePasse: "x" } })).rejects.toThrow();
});
```

- [ ] **Step 2 : Lancer → échec.**
- [ ] **Step 3 : Implémenter** — fonction SQL `jg_interdire_modification()` levant `'journal_audit est inaltérable'` ; triggers `BEFORE UPDATE OR DELETE` (par ligne) et `BEFORE TRUNCATE` (par instruction). `journaliser` refuse toute clé de `details` contenant `mot`, `password`, `secret`, `jeton`, `token` (insensible à la casse).
- [ ] **Step 4 : Vérifier → PASS** ; **Step 5 : Commit** — `feat(audit): journal inaltérable`.

---

### Task 6 : Authentification (2 comptes, sessions, verrouillage)

**Files :**
- Create : `src/lib/auth/{motdepasse,sessions,verrouillage,actions}.ts`, `src/middleware.ts`, `scripts/creer-utilisateur.ts`
- Modify : `src/app/connexion/page.tsx` (formulaire réel)
- Test : `tests/integration/auth.test.ts`, `tests/e2e/connexion.spec.ts`

**Interfaces :**
- Consumes : tables `utilisateur`, `session` ; `journaliser`.
- Produces :
  - `hacherMotDePasse(mdp: string): Promise<string>` / `verifierMotDePasse(hash: string, mdp: string): Promise<boolean>` (argon2id). Mot de passe : **12 caractères minimum**.
  - `creerSession(utilisateurId: string, appareil: string): Promise<{ jeton: string; expireAt: Date }>` — jeton 32 octets aléatoires base64url, stocké en **SHA-256** ; durée **30 jours**, glissante quand il reste < 15 jours.
  - `validerSession(jeton: string): Promise<{ utilisateur: UtilisateurPublic; session: SessionPublique } | null>` ; `revoquerSession(jeton: string)` ; `revoquerToutesSessions(utilisateurId: string)`.
  - Cookie **`jg_session`** : `httpOnly`, `secure`, `sameSite: "lax"`, `path: "/"`.
  - `tenterConnexion(email: string, mdp: string, appareil: string): Promise<{ ok: true; jeton: string } | { ok: false; raison: "identifiants" | "verrouille"; reessayerApres?: Date }>` — **5 échecs consécutifs ⇒ verrou 15 min** ; email comparé en minuscules ; messages UI : « Identifiants incorrects » (identique compte inconnu / mauvais mot de passe) et « Trop de tentatives. Réessayez dans 15 minutes. »
  - `middleware.ts` : toute route exige une session valide sauf `/connexion`, `/api/sante`, `/manifest.webmanifest`, `/sw.js`, `/hors-ligne.html`, `/icones/*` ; sinon redirection `/connexion`.
  - `pnpm jg:utilisateur --email <e> --nom <n>` : demande le mot de passe deux fois (saisie masquée), crée ou met à jour (upsert sur `email`).

- [ ] **Step 1 : Tests d'intégration**

```ts
test("connexion réussie puis session valide (email insensible à la casse)", async () => {
  await creerUtilisateurTest("b@exemple.test", "un-mot-de-passe-long");
  const r = await tenterConnexion("B@Exemple.test", "un-mot-de-passe-long", "Pixel");
  expect(r.ok).toBe(true);
  if (r.ok) expect(await validerSession(r.jeton)).not.toBeNull();
});
test("5 échecs verrouillent 15 min, même avec le bon mot de passe ensuite", async () => {
  for (let i = 0; i < 5; i++) await tenterConnexion("b@exemple.test", "faux", "PC");
  expect(await tenterConnexion("b@exemple.test", "un-mot-de-passe-long", "PC"))
    .toMatchObject({ ok: false, raison: "verrouille" });
});
test("compte inconnu : même réponse que mauvais mot de passe", async () =>
  expect(await tenterConnexion("inconnu@exemple.test", "x", "PC")).toEqual({ ok: false, raison: "identifiants" }));
test("le jeton n'est jamais stocké en clair", async () => {
  /* connexion ok → select session.id ; expect(id).not.toBe(jeton) ; expect(id).toMatch(/^[0-9a-f]{64}$/) */
});
test("se déconnecter partout coupe tous les appareils", async () => {
  /* 2 sessions (Pixel, PC) → revoquerToutesSessions → validerSession(...) === null pour les deux */
});
test("session expirée refusée", async () => { /* expire_at = maintenant - 1 min → null */ });
```

- [ ] **Step 2 : Test e2e** `tests/e2e/connexion.spec.ts` : connexion OK → accueil ; serveur arrêté puis relancé entre deux navigations → toujours connecté ; accès à `/` sans cookie → `/connexion`.
- [ ] **Step 3 : Lancer → échec** ; **Step 4 : Implémenter** ; **Step 5 : Vérifier** — `pnpm verifier && pnpm test:e2e` → PASS.
- [ ] **Step 6 : Commit** — `feat(auth): comptes, sessions glissantes, verrouillage, audit`.

---

### Task 7 : Interface de base responsive et thèmes

**Files :**
- Create : `src/app/(app)/layout.tsx`, `src/app/(app)/page.tsx`, `src/app/(app)/reglages/page.tsx`, `src/components/navigation.tsx`, `src/components/selecteur-theme.tsx`, `src/components/ui/*` (shadcn : button, card, input, label, radio-group, sonner)
- Modify : `src/app/globals.css`, `src/app/connexion/page.tsx`
- Test : `tests/e2e/interface.spec.ts`

**Interfaces :**
- Produces : `modifierTheme(theme: "clair" | "sombre" | "systeme"): Promise<void>` (server action, journalisée `theme.modifie`) ; variable CSS `--accent: #4A9EFF` ; navigation **latérale ≥ 1024 px** (`data-testid="nav-laterale"`), **en bas < 1024 px** (`data-testid="nav-bas"`) ; entrées du bloc 0 : « Accueil », « Réglages ».
- Textes fixés :
  - Connexion : titre « Joliment Géré », accroche « Tout est joliment géré chez nous », ligne discrète « J·O·L·I·M·E·N·T ».
  - Accueil vide : « Rien à faire pour l'instant. Tout est joliment géré. »
  - Réglages : « Thème » (« Clair » / « Sombre » / « Comme l'appareil »), « Se déconnecter », « Se déconnecter de tous les appareils ».

- [ ] **Step 1 : Tests e2e**

```ts
test("téléphone : navigation en bas", async ({ page }, info) => {
  test.skip(info.project.name !== "telephone");
  await seConnecter(page, "b"); await expect(page.getByTestId("nav-bas")).toBeVisible();
});
test("PC : barre latérale", async ({ page }, info) => {
  test.skip(info.project.name !== "pc");
  await seConnecter(page, "a"); await expect(page.getByTestId("nav-laterale")).toBeVisible();
});
test("le thème est propre à chaque utilisateur et persiste", async ({ page }) => {
  await seConnecter(page, "a"); await page.goto("/reglages"); await page.getByLabel("Sombre").check();
  await page.reload(); await expect(page.locator("html")).toHaveClass(/dark/);
  await seConnecter(page, "b"); await expect(page.locator("html")).not.toHaveClass(/dark/);
});
test("accueil vide", async ({ page }) => {
  await seConnecter(page, "a");
  await expect(page.getByText("Rien à faire pour l'instant. Tout est joliment géré.")).toBeVisible();
});
```

- [ ] **Step 2 : Lancer → échec** ; **Step 3 : Implémenter** (`pnpm dlx shadcn@latest init` ; classe `dark` posée côté serveur depuis `utilisateur.theme`, `systeme` = `prefers-color-scheme`) ; texte foncé sur fond `#4A9EFF` (contraste ≥ 4,5:1).
- [ ] **Step 4 : Vérifier** → PASS sur `pc` et `telephone` ; **Step 5 : Commit** — `feat(ui): mise en page PC/téléphone, thèmes par utilisateur`.

---

### Task 8 : Appli installable (PWA) et page « pause » hors ligne

**Files :**
- Create : `src/app/manifest.ts`, `public/sw.js`, `public/hors-ligne.html`, `public/icones/{icone-192.png,icone-512.png,icone-maskable-512.png}`, `src/components/enregistrer-sw.tsx`
- Test : `tests/e2e/pwa.spec.ts`

**Interfaces :**
- Produces : manifest `name: "Joliment Géré"`, `short_name: "Joliment"`, `lang: "fr"`, `display: "standalone"`, `theme_color: "#4A9EFF"`, `start_url: "/"`. Service worker : à l'installation, met en cache **uniquement** `/hors-ligne.html` et les icônes ; navigations *network-first* avec repli sur `/hors-ligne.html` ; **jamais de mise en cache d'une page authentifiée ni de `/api/*`**.
- Texte fixé de `hors-ligne.html` : titre « Joliment Géré fait une pause » ; texte « L'appli est éteinte pour le moment (jour rouge ou maintenance). Elle revient automatiquement au prochain démarrage. Rien n'est perdu. »

- [ ] **Step 1 : Tests**

```ts
test("manifest valide", async ({ request }) => {
  const m = await (await request.get("/manifest.webmanifest")).json();
  expect(m).toMatchObject({ name: "Joliment Géré", display: "standalone", theme_color: "#4A9EFF", lang: "fr" });
});
test("serveur injoignable → page de pause", async ({ page, context }) => {
  await seConnecter(page, "a"); await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true); await page.reload();
  await expect(page.getByText("Joliment Géré fait une pause")).toBeVisible();
});
test("aucune page authentifiée en cache", async ({ page }) => {
  await seConnecter(page, "a");
  const chemins = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (n) =>
    (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)))).flat());
  expect(chemins.every((p) => p === "/hors-ligne.html" || p.startsWith("/icones/"))).toBe(true);
});
```

- [ ] **Step 2 : Lancer → échec** ; **Step 3 : Implémenter** ; **Step 4 : Vérifier → PASS** ; **Step 5 : Commit** — `feat(pwa): installable + page de pause hors ligne`.

---

### Task 9 : Worker, tâches planifiées, rattrapage après arrêt, santé

**Files :**
- Create : `src/worker/index.ts`, `src/worker/planificateur.ts`, `src/worker/taches/battement.ts`, `src/app/api/sante/route.ts`
- Modify : `package.json` (script `worker` ; build `tsup src/worker/index.ts --out-dir dist`)
- Test : `tests/integration/planificateur.test.ts`, `tests/integration/sante.test.ts`

**Interfaces :**
- Consumes : pg-boss (schéma `pgboss`, même base), table `execution_tache`.
- Produces :
  - `type DefinitionTache = { nom: string; intervalleMinutes: number; executer: (ctx: { signal: AbortSignal }) => Promise<void> }`
  - `enregistrerTache(def: DefinitionTache): Promise<void>` — upsert `execution_tache` (`ON CONFLICT (nom)`).
  - `rattraperTachesEnRetard(maintenant: Date): Promise<string[]>` — met en file **une seule fois** (pg-boss `singletonKey = nom`) chaque tâche dont `derniere_reussite_at` est nulle ou antérieure à `maintenant - intervalle_minutes` ; renvoie les noms mis en file. Appelée au démarrage du worker puis toutes les minutes.
  - Réussite → `derniere_reussite_at = now()` ; échec → `derniere_erreur`, `derniere_erreur_at` + reprise pg-boss (`retryLimit: 5`, `retryBackoff: true`).
  - Arrêt sur `SIGTERM` : `boss.stop({ graceful: true, timeout: 60_000 })`, `AbortSignal` transmis aux tâches.
  - Tâche `battement` (intervalle **5 min**) : réussit sans autre effet.
  - `GET /api/sante` → `200 {"etat":"ok","base":"ok","worker":"ok"}` ; `worker: "en_retard"` si `battement` n'a pas réussi depuis **> 10 min** ; `503 {"etat":"ko","base":"ko",...}` si la base ne répond pas. **Aucune donnée personnelle** dans la réponse.

- [ ] **Step 1 : Tests**

```ts
test("tâche jamais exécutée → mise en file", async () => {
  await enregistrerTache({ nom: "t1", intervalleMinutes: 60, executer: async () => {} });
  expect(await rattraperTachesEnRetard(new Date())).toEqual(["t1"]);
});
test("après 26 h éteint, une tâche en retard n'est mise en file qu'une fois", async () => {
  /* derniere_reussite_at = maintenant - 26 h ; 3 appels à rattraperTachesEnRetard → 1 seul job pg-boss "t1" */
});
test("tâche tuée en cours est rejouée une fois", async () => {
  /* worker démarré ; tâche qui incrémente un compteur en base après une attente ;
     boss.stop({ graceful: false }) pendant l'attente ; redémarrage → compteur = 1 exactement */
});
test("santé : worker en retard", async () => {
  /* battement réussi il y a 11 min → GET /api/sante → { etat: "ok", worker: "en_retard" } */
});
```

- [ ] **Step 2 : Lancer → échec** ; **Step 3 : Implémenter** ; **Step 4 : Vérifier** — `pnpm test tests/integration` → PASS ; manuel : `pnpm worker` puis, après 5 min, `curl -s localhost:3000/api/sante` → `"worker":"ok"`.
- [ ] **Step 5 : Commit** — `feat(worker): tâches planifiées, rattrapage, santé`.

---

### Task 10 : Conteneurs, déploiement clawhost, accès Tailscale, scripts jour rouge

**Files :**
- Create : `deploy/Containerfile`, `deploy/env/joliment.env.exemple`, `deploy/quadlets/{joliment.network,joliment-db.container,joliment-app.container,joliment-worker.container}`, `deploy/scripts/{jg-demarrer.sh,jg-arreter.sh,jg-tailscale.sh}`, `docs/exploitation.md`
- Test : `tests/bats/scripts-deploiement.bats`

**Interfaces :**
- Produces :
  - Image `localhost/joliment-gere:<git-sha>` (+ `latest`), multi-étapes, utilisateur non root, contient `server.js` (Next standalone), `dist/worker.js`, `drizzle/`.
  - Utilisateur système **`joliment`** sur clawhost, Podman **rootless**, `loginctl enable-linger joliment`, quadlets dans `~joliment/.config/containers/systemd/`.
  - `joliment-db` : `postgres:16`, volume `joliment-db-data`, **aucun port publié**.
  - `joliment-app` : `PublishPort=127.0.0.1:3000:3000`, `EnvironmentFile=%h/.config/joliment/joliment.env` (droits `0600`), exécute `drizzle-kit migrate` puis `node server.js`.
  - `joliment-worker` : `node dist/worker.js`, `TimeoutStopSec=90`.
  - `jg-demarrer.sh` : db → attend `pg_isready` (max 60 s, sinon **code 3** « La base ne répond pas après 60 s ») → worker → app → attend `/api/sante` `etat=ok` (max 120 s, sinon **code 5**) → affiche « Joliment Géré est démarré ».
  - `jg-arreter.sh` : `systemctl --user stop` dans l'ordre **app → worker → db**, chaque étape journalisée.
  - `jg-tailscale.sh` : `tailscale serve --bg --https=443 http://127.0.0.1:3000` puis contrôle `tailscale serve status`.

- [ ] **Step 1 : Tests bats** — `jg-demarrer.sh` → code 3 + message quand `pg_isready` factice échoue ; `jg-arreter.sh` appelle `systemctl` dans l'ordre app → worker → db (binaire `systemctl` factice dans `PATH` qui consigne ses arguments) ; `shellcheck deploy/scripts/*.sh` sans avertissement.
- [ ] **Step 2 : Lancer → échec** ; **Step 3 : Implémenter** + `docs/exploitation.md` (installation pas à pas sur clawhost, `vi ~/.config/joliment/joliment.env`, création des 2 comptes, rotation de la clé maître interdite sans procédure dédiée).
- [ ] **Step 4 : Vérifier sur clawhost**
  - `bats tests/bats` → PASS
  - `sudo -iu joliment bash deploy/scripts/jg-demarrer.sh` → « Joliment Géré est démarré »
  - `ss -ltnp | grep 3000` → uniquement `127.0.0.1:3000`
  - depuis un autre appareil du tailnet : `curl -s https://clawhost.<tailnet>.ts.net/api/sante` → `{"etat":"ok","base":"ok","worker":"ok"}`
  - `podman exec -it systemd-joliment-app pnpm jg:utilisateur …` pour Jeff puis Morgane (adresses saisies à ce moment-là, jamais dans le dépôt).
- [ ] **Step 5 : Commit** — `feat(deploy): Podman rootless, quadlets, Tailscale, scripts jour rouge`.

---

### Task 11 : Sauvegardes chiffrées et restauration testée

**Files :**
- Create : `deploy/scripts/jg-sauvegarde.sh`, `deploy/scripts/jg-restauration-test.sh`, `deploy/systemd/{jg-sauvegarde.service,jg-sauvegarde.timer,jg-restauration-test.service,jg-restauration-test.timer}`
- Test : `tests/bats/sauvegarde.bats`

**Interfaces :**
- Produces :
  - Variables (`joliment.env`) : `JG_NAS_MONTAGE=/mnt/nas/joliment`, `JG_AGE_DESTINATAIRE` (clé publique age), `JG_AGE_IDENTITE` (chemin de la clé privée, lu **uniquement** par la restauration).
  - `jg-sauvegarde.sh` : `mountpoint -q "$JG_NAS_MONTAGE"` sinon **code 2** « Partage NAS non monté : aucune sauvegarde écrite » ; ≥ 1 Go libre sinon **code 4** ; `pg_dump -Fc` (via `podman exec`) → `age -r` → fichier `.partiel` puis renommage en `"$JG_NAS_MONTAGE/sauvegardes/joliment-AAAA-MM-JJ_HHMM.dump.age"` ; rotation : **30 quotidiennes + la 1re de chaque mois sur 12 mois**.
  - Timer quotidien **03:15**, **`Persistent=true`** (rattrapage après un jour rouge).
  - `jg-restauration-test.sh` : déchiffre la plus récente, la restaure dans un `postgres:16` temporaire, vérifie la présence des tables de prod et **2 lignes** dans `utilisateur`, supprime le conteneur ; affiche « Restauration OK : 2 utilisateurs, N tables » ; timer **mensuel** ; code ≠ 0 en cas d'échec.

- [ ] **Step 1 : Tests bats**

```bash
@test "NAS non monté : code 2 et aucun fichier écrit" {
  JG_NAS_MONTAGE="$BATS_TEST_TMPDIR/absent" run deploy/scripts/jg-sauvegarde.sh
  [ "$status" -eq 2 ]
  [[ "$output" == *"Partage NAS non monté"* ]]
  [ -z "$(find "$BATS_TEST_TMPDIR" -name '*.dump*')" ]
}
@test "rotation : 30 quotidiennes + 12 mensuelles conservées" {
  # 400 fichiers factices datés sur 400 jours → exactement 42 restants (30 + 12 hors doublons du mois courant)
}
@test "échec de pg_dump : aucun .partiel ni .dump.age laissé" {
  # pg_dump factice qui sort en code 1 → status ≠ 0 et dossier sauvegardes inchangé
}
```

- [ ] **Step 2 : Lancer → échec** ; **Step 3 : Implémenter** ; **Step 4 : Vérifier sur clawhost** — `systemctl --user start jg-sauvegarde` → `.dump.age` présent sur le NAS ; `systemctl --user start jg-restauration-test` → « Restauration OK : 2 utilisateurs, N tables » ; `shellcheck` sans avertissement.
- [ ] **Step 5 : Commit** — `feat(ops): sauvegardes chiffrées, rotation, restauration testée`.

---

### Task 12 : Recette du bloc 0

**Files :** Create : `docs/recette/bloc-0.md` (cases à cocher, date, résultat)

- [ ] **Step 1 :** `pnpm verifier && pnpm test:e2e && bats tests/bats` → tout PASS.
- [ ] **Step 2 :** Téléphone de Morgane **en 4G** (Wi-Fi coupé), Tailscale actif : ouvrir l'URL, installer sur l'écran d'accueil, se connecter → « Rien à faire pour l'instant. Tout est joliment géré. »
- [ ] **Step 3 :** Jeff sur PC **et** Morgane sur téléphone connectés en même temps ; thèmes différents conservés.
- [ ] **Step 4 : Simulation jour rouge** — `jg-arreter.sh` → le téléphone affiche « Joliment Géré fait une pause » ; puis `jg-demarrer.sh` (après avoir reculé `derniere_reussite_at` de 26 h) → `battement` rattrapé une fois, sauvegarde rattrapée par le timer, sessions toujours valides.
- [ ] **Step 5 :** Restauration testée (Task 11) consignée avec la date.
- [ ] **Step 6 :** Journal d'audit : connexions/déconnexions des deux comptes présentes ; `journalctl --user -u joliment-app | grep -i -E "mot de passe|password"` → vide.
- [ ] **Step 7 : Commit** — `docs: recette du bloc 0 validée` ; `git tag bloc-0`.
