# Recette du bloc 1a : documents et assistant

Fonction `jg` à définir comme dans `docs/exploitation.md`. URL : `https://clawhost.<tailnet>.ts.net`. Aucune donnée
réelle, adresse ni secret dans ce fichier : les vraies questions vivent **hors du dépôt**.

> Le tag git `bloc-1a` n'est posé qu'après validation de la recette manuelle par Jeff et Morgane.

## Partie automatique (poste de dev)

- [ ] **Step 1 : tout est vert**, jamais en parallèle : `pnpm verifier`, `pnpm test:e2e` (pc et telephone), `pnpm test:bats`.
  Résultats : à consigner (date, commit, nombres de tests).

## Mise en service sur clawhost

À faire par Jeff, dans l'ordre de la partie « Bloc 1a » de `docs/exploitation.md`.

- [ ] **Step 2 : déploiement** : image pgvector, reconstruction app et worker, migrations passées (`jg systemctl --user status 'joliment-*'` : trois unités actives).
  - [ ] Image `docker.io/pgvector/pgvector:0.8.7-pg16-trixie` (PostgreSQL 16.16, Debian trixie, comme le volume existant).
    Versions de collation identiques :
    `jg podman exec -it systemd-joliment-db psql -U "<POSTGRES_USER>" -d "<POSTGRES_DB>" -c "select datname, datcollversion, pg_database_collation_actual_version(oid) from pg_database;"`
    → pour chaque base, les deux dernières colonnes sont égales (`template0` peut avoir une `datcollversion` vide).
    En cas d'écart : ne pas continuer (index de texte à reconstruire, voir `docs/exploitation.md`).
- [ ] **Step 3 : secrets** enregistrés : `paperless.jeton`, `imap.mot_de_passe_application`, `drive.compte_service`, `anthropic.cle_api` ;
  variables `JG_PAPERLESS_URL`, `JG_IMAP_UTILISATEUR` (et Ollama si non défaut) renseignées.
- [ ] **Step 4 : Ollama** : `curl -s http://192.168.2.3:11434/api/tags` liste `bge-m3` et le modèle de réponse.
- [ ] **Step 5 : premier passage** terminé (page Documents sans progression, `execution_tache` sans `derniere_erreur` récente).
  Zéro perte, compteurs relevés :
  - mails de `[Gmail]/Tous les messages` : ______ = indexés ______ + écartés ______ + en erreur visible ______
  - fichiers Drive partagés : ______ = indexés ______ + non pris en charge ______ + en erreur visible ______
  - [ ] les deux égalités sont exactes.

## Questions de référence

- [ ] **Step 6 : écrire une vingtaine de vraies questions** (Jeff et Morgane), chacune avec les mots attendus et le document
  qui la prouve, dans `/home/joliment/.config/joliment/questions-reference.json` (hors du dépôt, format dans
  `docs/exploitation.md`, partie 7).
- [ ] **Step 7 : rejeu** : `jg podman exec -it systemd-joliment-app node dist/questions-reference.js /tmp/qr.json`.
  Résumé obtenu : ___ justes, ___ rien trouvé, ___ à relire (sur ___).
  - [ ] Les « à relire » sont tous relus à la main : **0 réponse fausse affirmée** (une seule fait échouer la recette).
  - [ ] Au moins **3 questions sur 4** obtiennent une réponse juste et sourcée.
- [ ] **Step 8 : secours Claude vérifié à la main sur 3 questions** (poser dans l'appli une question que le local ne résout
  pas) : la proposition apparaît d'abord, rien ne part sans accord ; la réponse arrive avec ses sources ; la consommation du mois augmente.
  Aucun appel à Claude sans accord : `anthropic` absent du journal du worker pendant le rejeu.

## Téléphone

- [ ] **Step 9 : photo d'un document** depuis le téléphone (Tailscale actif) : le dépôt est accepté, le document apparaît
  ensuite dans la page Documents.
- [ ] **Step 10 : question depuis le téléphone** : réponse lisible, sources visibles et ouvrables.

## Panne du NAS

- [ ] **Step 11 : NAS éteint 30 min** : arrêter Ollama et Paperless sur l'Unraid (ou couper le NAS) pendant 30 minutes,
  alors que des mails arrivent, puis les redémarrer. Pendant la coupure puis une heure après le redémarrage :
  - [ ] aucun mail n'est parti dans « À vérifier » à cause de la panne (onglet À vérifier inchangé ;
    `select count(*) from mail where essais_tri > 0;` vaut 0) ;
  - [ ] aucune `erreur_index` posée (`select count(*) from mail where erreur_index is not null;` et idem sur `document` : 0) ;
  - [ ] `derniere_erreur` lisible dans `execution_tache` pendant la coupure (« Ollama injoignable : tri reporté »,
    « Paperless injoignable : envoi reporté »…), puis la tâche repasse en réussite après le redémarrage ;
  - [ ] une question posée pendant la coupure propose le secours Claude (si des extraits existent) au lieu de dire
    seulement que l'assistant est indisponible ; rien ne part sans accord ;
  - [ ] après le redémarrage, les mails en attente sont triés et les documents en attente arrivent dans Paperless.

## Clôture

- [ ] **Step 12 : validation** : tout ce qui précède est coché. Alors seulement, Jeff pose le tag :
  `git commit` de ce fichier mis à jour (`docs: recette du bloc 1a validée`), puis `git tag bloc-1a`.

Date de la recette manuelle : __ / __ / ____ ; validée par : Jeff ☐ Morgane ☐
