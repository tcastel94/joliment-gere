# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## État du dépôt

Le **Bloc 0 (socle)** est terminé : il a été fusionné dans `main`, installé sur clawhost et sa recette a été validée le 28/11/2026 (tag `bloc-0`, détails et dérogation sur le compte de Morgane dans `docs/recette/bloc-0.md`). Le **Bloc 1a (documents et assistant)** est **fusionné dans `main`, recette sur clawhost à faire** (`docs/recette/bloc-1a.md`) ; le 1b (factures) viendra ensuite. La **refonte de l'interface (direction A)** est fusionnée dans `main` depuis le 03/12/2026 ; la recette du 1a se fait sur cette interface. Le **Bloc 2a (comptes bancaires, historique depuis 2019, crédits)** passe avant le 1b (décision du 03/12/2026) : il est **construit sur sa branche, recette sur clawhost à faire** (`docs/recette/bloc-2a.md`). Installation et exploitation : `docs/exploitation.md` (partie « Bloc 1a » pour les secrets, variables et premier passage ; partie « Bloc 2a » pour l'import du classeur et les relevés). Documents de référence :

- `docs/superpowers/specs/2026-11-28-joliment-gere-design.md` : la **spec**. On y trouve les objectifs, les anti-objectifs, l'architecture, les entités et les 7 blocs de livraison.
- `docs/superpowers/specs/2026-11-28-joliment-gere-bloc1-design.md` : la conception du **Bloc 1** (documents, fournisseurs, assistant) ; `docs/superpowers/plans/2026-11-28-joliment-gere-bloc1a-documents-assistant.md` : le **plan du Bloc 1a**.
- `docs/superpowers/specs/2026-12-03-joliment-gere-bloc2-comptes-design.md` : la conception du **Bloc 2** (comptes, historique, crédits ; livraisons 2a et 2b) ; `docs/superpowers/plans/2026-12-03-joliment-gere-bloc2a-comptes.md` : le **plan du Bloc 2a**.
- `docs/superpowers/plans/2026-11-28-joliment-gere-bloc0-socle.md` : le plan du Bloc 0 (terminé), 12 tâches TDD. Les plans s'exécutent avec `superpowers:subagent-driven-development` ou `superpowers:executing-plans`.

Les blocs suivants auront chacun leur propre plan, écrit **après** la recette du bloc précédent. Un bloc doit être complet et testé avant de commencer le suivant.

Légende de la spec : **[Décidé]** = non négociable · **[Proposition]** = à valider avec Jeff · **[Builder]** = libre à l'implémenteur.

## Commandes

```bash
docker compose -f compose.dev.yaml up -d   # (ou podman-compose) Postgres 16 : dev 127.0.0.1:5433, test (tmpfs) :5434
cp .env.exemple .env && vi .env            # local, gitignoré (clé : openssl rand -base64 32)
pnpm db:generate / pnpm db:migrate         # migrations drizzle-kit (drizzle/)
pnpm dev                                   # appli Next.js (port 3100 : le 3000 est pris sur clawhost)
pnpm build && pnpm start                   # serveur standalone sur 127.0.0.1
pnpm worker                                # worker pg-boss (tsup → dist/worker.js)
pnpm verifier                              # lint + typecheck + Vitest : DOIT passer à la fin de chaque tâche
pnpm test tests/unit/montants.test.ts      # un seul fichier Vitest (projets "unitaire" et "integration")
pnpm test -t "nom du test"                 # un seul test
pnpm test:e2e                              # Playwright, projets "pc" et "telephone", port 3100, base de TEST
pnpm exec playwright test tests/e2e/pwa.spec.ts --project pc   # un seul fichier e2e
pnpm test:bats                             # scripts deploy/ (bats npm + stubs PATH), inclut shellcheck (à installer : apt-get install -y shellcheck)
pnpm jg:utilisateur --email <e> --nom <n>  # créer/mettre à jour un compte (max 2 ; ferme les sessions au changement de mdp)
pnpm jg:secret <nom>                       # enregistrer un secret chiffré (valeur sur stdin) : paperless.jeton, imap.mot_de_passe_application, drive.compte_service, anthropic.cle_api
pnpm jg:questions-reference <fichier.json> # rejeu des questions de référence, Ollama seul ; le fichier doit être HORS du dépôt (code 2 sinon)
pnpm jg:import-classeur <fichier.xlsx> [--correspondance <f.json>] [--appliquer]  # classeur historique, à blanc par défaut ; fichiers HORS du dépôt (code 2 sinon) ; en prod : `node dist/import-classeur.js` dans le conteneur de l'appli, fichiers dans son `/tmp` (voir exploitation)
```

- Les tests d'intégration et l'e2e **partagent la base de test** (`DATABASE_URL_TEST`, recréée à chaque fichier/run) : ne jamais les lancer en parallèle. Une garde refuse toute base dont le nom ne finit pas par `_test`.
- En e2e, chaque projet (pc / telephone) a ses **propres comptes** pour les tests qui modifient l'état (`compteDuProjet` dans `tests/e2e/comptes.ts`) ; ne pas partager un compte entre projets parallèles.
- Drizzle encapsule les erreurs PostgreSQL : le message d'origine (ex. trigger d'audit) est dans `error.cause`.

## Architecture

- **Un seul dépôt pnpm** qui contient l'appli Next.js 15 (App Router, sortie `standalone`) et un **worker Node séparé** (`src/worker/`). Les deux partagent le code de `src/lib`.
- **PostgreSQL 16** sert à la fois de base de l'appli et de file de tâches (**pg-boss**, schéma `pgboss`). Pas de Redis côté appli.
- **Production** sur clawhost (192.168.2.5) : 3 conteneurs Podman **rootless** déclarés en quadlets systemd (`joliment-db`, `joliment-app`, `joliment-worker`) sous l'utilisateur `joliment`. L'appli écoute sur 3000 dans le conteneur, publié **uniquement sur `127.0.0.1:3010`** (le 3000 de l'hôte est pris), et n'est accessible de l'extérieur que par `tailscale serve` (HTTPS obligatoire : le cookie `jg_session` est toujours `Secure`). Aucun port n'est ouvert sur la box. Les migrations tournent au démarrage de l'appli via `dist/migrer.js`.
- **Authentification** : le middleware (Edge) ne vérifie que la présence du cookie ; la vérification qui fait foi est `exigerSession()` (`src/lib/auth/cookie.ts`), à appeler dans **chaque page protégée et chaque server action**. Ne jamais exporter d'helper non-action depuis un fichier `"use server"`.
- **Worker** (`src/worker/planificateur.ts`, lire l'en-tête) : chaque exécution a son propre `AbortSignal` ; une exécution expirée ou interrompue n'est jamais comptée comme réussie, et une même tâche ne tourne jamais deux fois en même temps dans le processus. Les tâches doivent être idempotentes et écrire en une seule transaction finale.
- **Service worker** (`public/sw.js`) : il ne met en cache que la page de pause et les icônes. Il affiche la pause sur erreur réseau, sur 502/503/504 (Tailscale répond 502 quand l'appli est arrêtée) ou après 8 s sans réponse. Modifier `hors-ligne.html` impose d'incrémenter la version du cache.
- **NAS Unraid** (192.168.2.3) : il héberge Paperless-ngx (moteur documentaire, que les utilisateurs ne voient jamais : toute l'UI est maison), Ollama (IA locale pour l'extraction et la classification) et les sauvegardes chiffrées avec `age`. Sur clawhost, les sauvegardes vont dans `/mnt/nas/joliment` (fstab, CIFS, montage de `//TCASTELNAS/backups/joliment-gere` appartenant à `joliment`). Un dossier créé en root dans le terminal de l'Unraid n'est pas inscriptible par SMB : créer les dossiers du NAS depuis un montage SMB.
- **Documents et assistant (Bloc 1a)** : relève IMAP (`releve-mails`) → tri (`tri-mails`) → envoi à Paperless (`envoi-paperless`, aussi pour Drive via `synchro-drive` en lecture seule et pour les dépôts de l'appli) → `indexation` (vecteurs pgvector, `bge-m3`) → questions (`src/lib/assistant/moteur.ts`). Les tâches sont inactives tant que leur secret ou leur URL manque. Ollama répond d'abord ; Claude n'est appelé qu'avec l'accord de l'utilisateur (ou son réglage de secours automatique), sous plafond mensuel. La **garde des chiffres** refuse toute réponse dont un chiffre n'est pas justifié par une source, et sans source l'assistant dit « rien trouvé ». `JG_CONNECTEURS_FACTICES` (tests) n'est accepté que sur une base `*_test`.
- **Comptes (Bloc 2a, sans IA)** : relevés **OFX seulement** (SGML 1.x et XML 2.x, un compte par fichier, euros, 5 Mo), compte reconnu par son numéro (`src/lib/comptes/import-ofx.ts`). Empreinte d'une opération = compte + jour + montant + rang parmi les identiques du jour, **sans le libellé** (le `FITID` est gardé, jamais utilisé comme identité). Le contrôle des soldes s'enchaîne **d'un import au suivant** (solde précédent + opérations = solde annoncé, au centime) ; un écart n'importe rien, sauf « Importer quand même » (`ecart_accepte`, écart enregistré, ce solde devient la référence) ; un solde seulement « disponible » n'est pas contrôlé (le compte rendu le dit). Le compte rendu d'un dépôt nomme le compte et la période (« du … au … ») ; à la première question, un compte qui a déjà un autre numéro est refusé. Écran Comptes (foyer, mois en cours) : « Solde des comptes » = solde de fin du dernier relevé de chaque compte ouvert (comptable ou disponible), comptes sans solde connu nommés à part ; quel que soit le mois, une ligne par compte ouvert dont le dernier relevé contrôlé est un écart accepté, effacée seulement par un relevé suivant `ok` (`ecartsAcceptes`). `BASCULE` (`src/lib/db/schema/comptes.ts`, 01/01/2024 Paris) : le classeur (`jg:import-classeur`, à blanc puis `--appliquer` avec une correspondance validée hors dépôt, idempotent) fait foi avant, les relevés après. Règles (`src/lib/comptes/regles.ts`) : générales, par compte ou au montant exact (mensualités de crédit), la plus précise gagne, égalité contradictoire → « À classer » ; une règle **ne déclasse jamais** une opération `sur`. Vues foyer / maison / locatif (`totaux.ts`, `comparaison.ts`) : transfert interne compté nulle part, « À classer » toujours compté, « Non réparti » (foyer) pour charge, travaux ou achat sans bien. Un mois ou une année où un compte suivi n'est couvert ni par le classeur ni par un relevé accepté est « incomplet » avec le nom du compte (`couverture.ts`, couverture au jour : un mois couvert en partie est incomplet, spec §7). Crédits : échéancier **calculé en entiers** depuis la fiche (`src/lib/credits/echeancier.ts`), découpage capital / intérêts / assurance affiché seulement pour une fiche validée. Audit : `comptes.import`, `comptes.import_classeur`, `comptes.classement`, `comptes.virement`, `credits.enregistrement`, `credits.validation`, `credits.rattachement` (compteurs et identifiants seulement).
- **Partage du travail entre IA** : Ollama local lit et extrait ; l'API Claude rédige (courriers, analyses, conseils). **L'IA ne calcule jamais un chiffre affiché** : les chiffres viennent du SQL et du code, l'IA reçoit ces chiffres. Les sorties de l'IA sont validées par un JSON schema. En dessous du seuil de confiance, l'élément part dans la file « À vérifier ».
- **Jours rouges Tempo** : tout est éteint. Le worker rattrape les tâches au démarrage (`rattraperTachesEnRetard`, une seule mise en file par tâche grâce à `singletonKey`). Les tâches doivent être idempotentes. **Un envoi en attente n'est jamais envoyé automatiquement au redémarrage** : il est re-présenté pour confirmation.
- Le journal d'audit `journal_audit` est **inaltérable**, grâce à des triggers SQL (migration manuelle `drizzle/0001_audit_inalterable.sql`). `journaliser()` refuse les clés de `details` qui contiennent mot/password/secret/jeton/token.

## Conventions impératives

- **pnpm** exclusivement · **Drizzle** (jamais Prisma) · **`fetch` natif** (pas d'axios) · écritures en upsert `ON CONFLICT`.
- **Toutes les colonnes date/heure en `timestamptz`** ; affichage en `Europe/Paris` (`@date-fns/tz`). Un test d'intégration vérifie qu'aucune colonne n'est `timestamp without time zone`.
- **Montants en centimes (entier)**, jamais en flottant ni en `numeric` (un test le vérifie aussi). Pour lire et afficher les montants, passer par `parserEuros` / `formaterEuros` dans `src/lib/montants.ts`.
- **Identifiants, fichiers, UI et messages de commit en français** (ex. `tenterConnexion`, `execution_tache`, `feat(auth): …`). L'interface doit être simple et sans jargon (Morgane est une utilisatrice non technique) ; chaque action doit se faire en un ou deux gestes.
- Exactement **2 comptes avec les mêmes droits** (Jeff, Morgane) ; pas de rôle admin dans l'UI. Thème clair/sombre choisi par chaque utilisateur ; couleur d'accent `#4A9EFF`.
- **Aucun secret ni aucune adresse mail réelle dans le dépôt.** Les tests utilisent uniquement des adresses `@exemple.test`. Les secrets applicatifs sont chiffrés en AES-256-GCM en base (`src/lib/secrets.ts`). Ne jamais écrire de montant ni d'identité en clair dans les logs.
- **Zéro envoi non voulu** : tout mail ou recommandé passe par un brouillon, une relecture, puis une seconde confirmation (« Avez-vous bien relu le mail avant envoi ? »), suivie d'un délai d'annulation.
- Le service worker de la PWA ne met **jamais** en cache une page authentifiée ni `/api/*`.
- **Interface (direction A)** : composants partagés dans `src/components/jg/` ; couleurs en jetons `light-dark()` dans `src/app/globals.css`, reprises dans `src/lib/theme/jetons.ts` et vérifiées par `tests/unit/contrastes.test.ts` (texte ≥ 4,5:1 dans les deux thèmes : toute nouvelle couleur de texte y passe) ; le mouvement réduit coupe toutes les animations CSS dans `globals.css` (une animation en JavaScript, comme `Compteur`, teste elle-même `prefers-reduced-motion`) ; Tailwind 4 : `text-[--var]` est invalide, écrire `text-(--var)` ou un utilitaire nommé (`text-lien`).
- Code complet et commenté, avec un en-tête qui décrit le rôle du fichier. Scripts Bash : `#!/usr/bin/env bash`, `set -euo pipefail`, en-tête `@author : Jeff Pomponne`, shellcheck sans avertissement. Utiliser `vi` dans les exemples de la doc.
- Dépôt distant : **GitHub** `tcastel94/joliment-gere` est le dépôt de référence, c'est là qu'on pousse. Forgejo `http://192.168.2.3:3110/jeff/joliment-gere.git` (HTTP ; 3110 est le port web, pas SSH) n'en est qu'un **miroir en lecture seule** : un `git push` y est refusé (403). Un tag par bloc validé (`bloc-0`, …) : ne pas nommer une branche comme un tag.
