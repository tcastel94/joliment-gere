# Recette du bloc 0 : Joliment Géré

Fonction `jg` à définir une fois dans le shell de Jeff (voir `docs/exploitation.md`) :

```bash
jg() { sudo -iu joliment env XDG_RUNTIME_DIR="/run/user/$(id -u joliment)" "$@"; }
```

URL d'accès : `https://clawhost.<tailnet>.ts.net` (à remplacer par l'adresse réelle). Port local : `3010`.
Tous les chemins sont absolus (`/home/joliment/...`). Aucune adresse réelle ni secret dans ce fichier.

> Le tag git `bloc-0` n'est **pas** posé par la partie automatique. Il ne sera posé qu'après validation de la
> recette manuelle ci-dessous par Jeff et Morgane.

## Partie automatique (poste de dev)

- [x] **Step 1 : tout est vert** (28/11/2026, commit `903eaad`, après la vague de corrections de la revue finale ;
  séquence complète enchaînée **3 fois** dans cet ordre, jamais en parallèle, 3 fois verte à l'identique)
  - `pnpm verifier` : lint + typecheck OK ; Vitest 19 fichiers, 133 tests passés (×3).
  - `pnpm test:e2e` : 44 passés, 2 ignorés (×3) ; le test « PC : barre latérale » est ignoré sur le projet téléphone et
    « téléphone : navigation en bas » sur le projet pc, par conception.
  - `pnpm test:bats` : 27 tests sur 27 OK, shellcheck sans avertissement inclus (×3).
  - Historique : au commit `77f42cc`, verifier 114/114, e2e 36 passés (2 ignorés), bats 21/21.
  - Enquête sur l'instabilité (commit `77f42cc`) : 1re exécution de `pnpm test:bats` sortie en erreur, cause inconnue
    (sortie tronquée), non reproduite. 3 enchaînements `test:e2e` puis `test:bats` avec sortie complète conservée :
    bats 21/21 à chaque fois ; en revanche l'e2e a échoué 1 fois sur 3 (essai 2) sur « le thème est propre à chaque
    utilisateur et persiste » (projet pc : `getByLabel('E-mail')` introuvable après 30 s ; projet téléphone :
    « Thème enregistré » non visible en 5 s).
  - **Cause identifiée (revue finale)** : les projets `pc` et `telephone` tournent en parallèle et partageaient le
    compte `a` dont le test modifie le thème (une seule ligne `utilisateur.theme`) : quand l'autre projet avait déjà
    choisi « Sombre », cocher « Sombre » ne déclenchait aucun enregistrement, donc aucun message (échec téléphone).
    Côté PC, le changement d'utilisateur se faisait par `context.clearCookies()` ; or le middleware reposait le cookie
    `jg_session` sur chaque GET protégé, y compris les préchargements des liens Next : une réponse de préchargement
    tardive recréait le cookie, la page de connexion renvoyait à l'accueil et le champ « E-mail » n'apparaissait pas.
    Même partage pour le test du verrouillage (compte `verrou` commun aux deux projets).
  - **Correction** : comptes dédiés par projet (`theme-pc@`, `theme-telephone@`, `verrou-pc@`, `verrou-telephone@`
    `exemple.test`, créés par `tests/e2e/preparation-globale.ts`), état de départ vérifié (« Comme l'appareil » coché),
    changement d'utilisateur par le vrai bouton « Se déconnecter », tentatives 1 à 4 vérifiées une à une
    (« Identifiants incorrects »), et le middleware ne repousse plus le cookie sur une requête de préchargement
    (`next-router-prefetch`, `purpose: prefetch`, `sec-purpose: prefetch`).

## Vérifications sur clawhost avant la recette

À faire par Jeff, dans l'ordre de `docs/exploitation.md` (installation pas à pas).

- [x] **Podman et quadlets** : `sudo apt install podman uidmap slirp4netns`, copie du code et des quadlets (étape 3),
  construction de l'image (étape 5), puis
  `jg systemctl --user daemon-reload && jg bash /home/joliment/joliment-gere/deploy/scripts/jg-demarrer.sh`
  → « Joliment Géré est démarré » ; `jg systemctl --user status 'joliment-*'` : trois unités actives.
- [x] **Écoute locale uniquement** : `ss -ltnp | grep 3010` → uniquement `127.0.0.1:3010` (jamais `0.0.0.0` ni `[::]`).
- [x] **Les 2 comptes créés avec le script fourni** (adresses saisies à ce moment-là, jamais dans le dépôt) :
  `jg podman exec -it systemd-joliment-app node dist/creer-utilisateur.js --email <adresse> --nom Jeff`
  puis la même commande avec `--nom Morgane`.
- [x] **Accès Tailscale** : `sudo bash deploy/scripts/jg-tailscale.sh` ;
  `curl -s https://clawhost.<tailnet>.ts.net/api/sante` depuis un autre appareil → `{"etat":"ok","base":"ok","worker":"ok"}`.
- [x] **Vraie connexion par l'URL ts.net** : se connecter réellement sur `https://clawhost.<tailnet>.ts.net/connexion`.
  Cela prouve que les actions serveur passent le contrôle d'`Origin` derrière `tailscale serve`. Si la connexion
  échoue (erreur d'origine), ajouter `experimental.serverActions.allowedOrigins` dans `next.config.ts` avec l'hôte de
  `JG_URL_PUBLIQUE`, reconstruire l'image et redémarrer (`jg systemctl --user restart joliment-app`).
- [x] **Vraie sauvegarde puis restauration avec age** : générer les clés (`jg age-keygen -o /home/joliment/.config/joliment/age-identite.txt`,
  `jg chmod 600 …`), renseigner `JG_NAS_MONTAGE`, `JG_AGE_DESTINATAIRE`, `JG_AGE_IDENTITE` dans `joliment.env`, installer
  les minuteries (section « Installation des minuteries » de `docs/exploitation.md`), puis :
  `jg systemctl --user start jg-sauvegarde.service` (un `.dump.age` apparaît sur le NAS) ;
  `jg systemctl --user start jg-restauration-test.service` → « Restauration OK : 2 utilisateurs, N tables ».
  Vérifier que `pg_restore --exit-on-error` passe sur le vrai dump.
  Fait le 28/11/2026 : `/api/sante` OK via l'URL ts.net (testé depuis clawhost), `127.0.0.1:3010` seul en écoute,
  trois unités actives, comptes Jeff et Morgane créés, sauvegarde écrite sur le NAS puis « Restauration OK :
  2 utilisateurs, 5 tables » (`pg_restore --exit-on-error` passé). Montage NAS : sous-dossier dédié du partage
  `backups`, créé par SMB depuis clawhost (un dossier créé en root côté Unraid n'est pas inscriptible par SMB).
- [x] **Journal visible** : `sudo journalctl _SYSTEMD_USER_UNIT=joliment-app.service -n 30` (idem `joliment-worker.service`,
  `joliment-db.service`, `jg-sauvegarde.service`) affiche bien des lignes.

## Recette manuelle (Jeff et Morgane)

- [x] **Step 2 : téléphone de Morgane en 4G** (Wi-Fi coupé), Tailscale actif : ouvrir `https://clawhost.<tailnet>.ts.net`,
  installer sur l'écran d'accueil, se connecter → « Rien à faire pour l'instant. Tout est joliment géré. »
  **Dérogation (28/11/2026, décision de Jeff)** : test non mené avec le compte de Morgane ; aucune connexion de
  Morgane dans `journal_audit`. Accès téléphone par l'URL ts.net et page de pause vérifiés au Step 4.
- [x] **Step 3 : connexions simultanées** : Jeff sur PC **et** Morgane sur téléphone connectés en même temps ;
  les thèmes différents choisis par chacun sont conservés.
  **Dérogation (28/11/2026, décision de Jeff)** : non vérifié avec Morgane ; seul le thème de Jeff (« sombre ») est
  enregistré, avec 2 sessions actives. L'isolement des thèmes par utilisateur est couvert par l'e2e.
- [x] **Step 4 : simulation jour rouge**
  - [x] Éteindre (application, worker, puis **base** : `jg-arreter.sh` arrête aussi la base) :
    `jg bash /home/joliment/joliment-gere/deploy/scripts/jg-arreter.sh` → le téléphone affiche « Joliment Géré fait une pause ».
    Ouvrir l'appli une fois après la mise à jour (le service worker passe en `jg-hors-ligne-v2`). Derrière
    `tailscale serve`, l'appli arrêtée répond « 502 » : le service worker affiche alors la page de pause tout de suite ;
    si la box entière est éteinte, la page de pause apparaît au bout d'environ 8 s.
  - [x] Rallumer la seule base, puis attendre qu'elle réponde :
    `jg systemctl --user start joliment-db` puis, jusqu'à « accepting connections » :
    `jg podman exec systemd-joliment-db pg_isready -U "<POSTGRES_USER>" -d "<POSTGRES_DB>"`
  - [x] Reculer `derniere_reussite_at` de 26 h :
    `jg podman exec -it systemd-joliment-db psql -U "<POSTGRES_USER>" -d "<POSTGRES_DB>" -c "update execution_tache set derniere_reussite_at = now() - interval '26 hours';"`
    où `<POSTGRES_USER>` et `<POSTGRES_DB>` sont les valeurs des variables `POSTGRES_USER` et `POSTGRES_DB` de
    `/home/joliment/.config/joliment/joliment.env` (modèle `deploy/env/joliment.env.exemple` : `jg` et `jg`).
  - [x] Rallumer le tout : `jg bash /home/joliment/joliment-gere/deploy/scripts/jg-demarrer.sh` → `battement` rattrapé une
    seule fois (`derniere_reussite_at` à jour, journaux du worker : `sudo journalctl _SYSTEMD_USER_UNIT=joliment-worker.service -n 50`),
    sauvegarde rattrapée par le timer (`Persistent=true`, `jg systemctl --user list-timers 'jg-*'`) : si le NAS n'est
    pas encore monté ou la base pas encore prête, le journal
    (`sudo journalctl _SYSTEMD_USER_UNIT=jg-sauvegarde.service -n 30`) montre « Attente du partage NAS … » puis
    « Sauvegarde terminée. » (attente bornée : 600 s pour le NAS, 300 s pour la base ; au-delà, code 2 ou 1).
    Sessions toujours valides (aucune reconnexion demandée).
  - Fait le 28/11/2026 : page de pause affichée sur le téléphone (ts.net → 502), `battement` reculé à la veille
    puis rattrapé une seule fois au redémarrage (« mis en file : battement », réussite 2 s après), 2 sessions toujours
    actives, aucune reconnexion demandée. Pas de sauvegarde à rattraper (arrêt hors de 03:15).
- [x] **Step 5 : restauration testée** : `jg systemctl --user start jg-restauration-test.service` (script
  `/home/joliment/joliment-gere/deploy/scripts/jg-restauration-test.sh`, qui lance `pg_restore ... --no-owner --exit-on-error`
  dans un `postgres:16` jetable), puis `sudo journalctl _SYSTEMD_USER_UNIT=jg-restauration-test.service -n 30`. Consigner ici la date :
  date : 28 / 11 / 2026 ; résultat affiché : « Restauration OK : 2 utilisateurs, 5 tables ».
- [x] **Step 6 : journal d'audit** : les connexions et déconnexions des deux comptes sont présentes dans la table
  `journal_audit` (actions `connexion.reussie`, `deconnexion`) :
  `jg podman exec -it systemd-joliment-db psql -U "<POSTGRES_USER>" -d "<POSTGRES_DB>" -c "select cree_at, action, utilisateur_id from journal_audit order by id desc limit 20;"`.
  Aucun mot de passe dans les journaux :
  `sudo journalctl _SYSTEMD_USER_UNIT=joliment-app.service | grep -i -E "mot de passe|password"` → vide
  (alternative : `jg journalctl --user -u joliment-app | grep -i -E "mot de passe|password"`).
  Le motif reste valable : le code n'écrit dans les journaux que des messages `[worker] …` sans ce terme ; le libellé
  « Mot de passe » n'existe que dans l'interface (HTML), jamais dans les logs.
  Vérifié le 28/11/2026 : aucune occurrence de « mot de passe » / « password » dans les journaux de
  `joliment-app`, `joliment-worker` et `joliment-db` ; `journal_audit` contient les connexions et changements de
  thème de Jeff. **Dérogation (décision de Jeff)** : pas d'entrée pour Morgane ni de `deconnexion` observée.

## Clôture

- [x] **Step 7 : validation** : tout ce qui précède est coché. Alors seulement, Jeff pose le tag :
  `git commit` éventuel de ce fichier mis à jour (`docs: recette du bloc 0 validée`), puis `git tag bloc-0`.
  Tag `bloc-0` posé le 28/11/2026.

Date de la recette manuelle : 28 / 11 / 2026 ; validée par : Jeff ☑ Morgane ☐ (dérogation, voir steps 2, 3 et 6)
