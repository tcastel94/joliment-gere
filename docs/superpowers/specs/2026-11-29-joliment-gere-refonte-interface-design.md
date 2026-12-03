# Joliment Géré : refonte de l'interface (direction A, « Calme et chaleureux »)

> 29/11/2026, rédigé avec Jeff (Claude). Complète la spec générale `docs/superpowers/specs/2026-11-28-joliment-gere-design.md`
> (§2 utilisateurs, simplicité, un ou deux gestes) et la conception du Bloc 1. Maquettes validées par Jeff (« c'est parfait ») :
> https://claude.ai/artifact/FmHZQRybW9wssA8nWNqhm9 — artboards `Main` (accueil A), `Questions`, `Documents`, `Mail`,
> `Document`, `Connexion`, `Reglages`, `Telephone`. Les maquettes font foi pour la mise en page, les couleurs, les textes et
> les animations ; ce document dit d'où viennent les vraies données et ce qui change dans le code.

Légende : **[Décidé]** choisi par Jeff · **[Choix du concepteur]** proposé par Claude, corrigeable · **[Builder]** libre.

## 1. Intention et pourquoi

L'interface livrée avec le Bloc 1a est fonctionnelle mais « moche, sommaire, old school » : rien ne donne envie de l'ouvrir et
l'accueil est vide. **But** : une appli que Morgane a envie d'ouvrir chaque jour, qui montre d'un coup d'œil l'état du foyer,
avec un vrai tableau de bord animé et toutes les infos utiles, sur PC et téléphone, sans perdre la simplicité exigée par la
spec (§2 : sans jargon, chaque action en un ou deux gestes).

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Reprendre **tous les écrans** dans la direction A : accueil (tableau de bord), Questions, Documents (Progression / À vérifier /
  Écartés / ajout), page d'un mail, page d'un document, Connexion, Réglages, navigation PC (barre latérale) et téléphone (barre
  en bas).
- **Accueil avec les vraies données** (§5).
- Des **composants réutilisables** (§6) pour que les blocs suivants héritent du style sans effort.
- Animations sobres (apparition des cartes, compteurs qui défilent, anneau et barres qui se remplissent, points « je lis ») qui
  **respectent `prefers-reduced-motion`** (aucune animation si le réglage est actif).

**Non-objectifs**
- Aucune nouvelle fonction métier : mêmes actions serveur, mêmes règles (consentement Claude, garde des chiffres, tri, dépôt).
- Pas de nouvel écran au-delà des maquettes ; les cartes « Bientôt ici » sont de simples étiquettes.
- Pas de changement des URL (`/`, `/questions`, `/documents`, `/documents/[id]`, `/mails/[id]`, `/reglages`, `/connexion`).

**Anti-objectifs (échec même si « c'est joli »)**
- Une donnée fictive ou un chiffre inventé affiché comme réel : tout chiffre de l'accueil vient du SQL ; une donnée absente
  s'affiche comme absente (« — », « pas encore »), jamais comme 0 trompeur.
- Une régression d'accessibilité (contraste < 4,5:1, cible < 44 px, contrôle sans libellé, piège au clavier).
- Une page authentifiée ou `/api/*` mise en cache par le service worker ; une action sans `exigerSession()`.
- Un écran plus lent : l'accueil se charge en une requête serveur, sans attendre Ollama ni Paperless.

## 3. Contraintes

- Stack existante : Next.js 15 App Router (composants serveur), Tailwind v4, shadcn/ui, `lucide-react` pour les icônes (déjà
  installé), thème par `light-dark()` + classe `.dark` / `data-theme="systeme"` (src/app/globals.css) — le choix de thème par
  utilisateur et son enregistrement restent ceux du Bloc 0.
- Police **Manrope** [Décidé par la maquette], chargée par `next/font/google` (auto-hébergée au build, aucune requête vers
  Google à l'exécution) [Choix du concepteur] ; la construction de l'image sur clawhost a accès au réseau (elle télécharge déjà
  les paquets pnpm et les images).
- Le contrat du thème ne change pas : mêmes valeurs enregistrées (`clair`, `sombre`, `systeme`), même attribut `data-theme` et
  même classe `.dark` ; seules l'apparence du sélecteur (trois cartes avec aperçu) et la navigation changent de forme.
- Couleurs de la maquette A, en jetons CSS clair/sombre : fond `#f4f6fa` / `#0e141d`, carte `#ffffff` / `#161e2a`, texte
  `#142033` / `#e8eef6`, discret `#5b6678` / `#9aa7b8`, trait `#dfe5ee` / `#263244`, douce `#eef3fa` / `#1e2938`, lien
  `#1f6fd1` / `#7cb8ff`, accent `#4A9EFF` (texte foncé `#08182e` dessus), vert `#3bb273`, orange `#F5A524`, bandeau vedette en
  dégradé `#2f7fe0 → #4a9eff`. Rayons 14–28 px, ombres douces.
- Conventions du dépôt : français partout, en-tête de fichier, `exigerSession()`, jamais d'helper non-action exporté d'un fichier
  `"use server"`, e2e par projet (pc / telephone) avec comptes dédiés.

## 4. Approches considérées

Direction visuelle **[Décidé : A]** parmi A « Calme et chaleureux », B « Tableau de bord riche », C « Fil d'actions ».

Mise en œuvre :

| | Approche | Pour | Contre |
|---|---|---|---|
| **1 ✅** | Reprendre les écrans existants sur la base Tailwind + shadcn, avec une petite bibliothèque de composants maison (§6) et les jetons de la maquette | Aucune dépendance lourde, garde le thème et les tests existants, cohérent avec le code | Plus de travail de mise en forme écran par écran |
| 2 | Adopter une bibliothèque de composants complète (type Mantine / Chakra) | Composants riches tout faits | Double système de thème, poids, réécriture des tests, style « générique » |
| 3 | Copier le HTML des maquettes tel quel | Fidélité immédiate | Styles en ligne, pas de composants, pas de vraies données ni d'accessibilité serveur |

## 5. Accueil : données réelles [Choix du concepteur]

Une fonction serveur `donneesAccueil(utilisateurId)` (src/lib/accueil/donnees.ts) renvoie tout ce que l'accueil affiche, en
requêtes SQL simples, sans appel à Ollama, Paperless, Gmail ou Drive :
- **Salutation** : « Bonjour <nom affiché> », date du jour en heure de Paris (« Dimanche 29 novembre »).
- **Phrase d'état** : choisie par le code selon l'état (premier passage en cours, mails à vérifier, une connexion en panne, tout
  est à jour). Exemples : « Vos documents s'installent tranquillement. Rien d'urgent aujourd'hui. », « 253 mails attendent votre
  avis. », « Google Drive ne répond pas depuis 2 h. ».
- **Bandeau question** : champ + « Demander » vers `/questions?q=…` (préremplit, comme aujourd'hui) + 3 suggestions fixes,
  génériques, sans nom de bien ni de personne : « Quand se termine l'assurance habitation ? », « Quel est notre fournisseur
  d'électricité ? », « Quels documents avons-nous pour la maison ? ».
- **Données des maquettes** : tous les noms, montants, compteurs et titres des maquettes sont illustratifs. Ne sont recopiés
  tels quels que les textes fixes listés ici (salutation, titres de cartes, libellés de boutons, suggestions, « Bientôt ici »,
  états vides et messages d'erreur) ; tout le reste vient des données.
- **Carte « Installation de vos documents »** : anneau = mails relevés / `curseur_imap.total_boite` ; détails : relevés, sur N,
  « En cours » tant que l'historique n'est pas fini (curseur `uid_bas` > 1) sinon « Terminée ». Estimation de durée : aucune
  si on ne sait pas la calculer honnêtement [Choix du concepteur : afficher « En cours » sans durée]. Trois états
  [Choix du concepteur] : (a) **pas de boîte branchée** (aucun `curseur_imap`, ou `total_boite` nul) → carte « Vos documents »
  avec « La boîte mail n'est pas encore branchée. » et les seuls compteurs disponibles (documents du Drive, dépôts) ;
  (b) **premier passage en cours** → anneau et « En cours » ; (c) **passage terminé** (`uid_bas` ≤ 1) → la carte devient
  « Vos documents » : anneau plein vert, « À jour », totaux (mails gardés, documents archivés, passages consultables).
- **Carte « À vérifier »** : nombre de mails `a_verifier`, bouton vers `/documents?onglet=verifier`.
- **Carte « Connexions »** : Gmail, Google Drive, Archive (Paperless), Assistant local (Ollama), Claude (secours). État calculé
  depuis la configuration (secret/URL présents) et `execution_tache` [Choix du concepteur] :
  - correspondance : Gmail ↔ `releve-mails`, Google Drive ↔ `synchro-drive`, Archive ↔ `envoi-paperless`, Assistant local ↔
    `tri-mails` et `indexation` (en panne si l'une des deux a pour dernière erreur un message « Ollama injoignable … » plus
    récent que sa dernière réussite), Claude ↔ `configClaude()` seulement ;
  - **non branché** (secret ou URL absent ; pour Claude : « Non activé ») → point gris ;
  - **en panne** quand `derniere_erreur_at` est plus récente que `derniere_reussite_at` → point orange, « Ne répond pas depuis
    <durée depuis la dernière réussite> » (ou « Ne répond pas » s'il n'y a jamais eu de réussite) ;
  - sinon **en ordre** → point vert : « En cours » pour Gmail tant que le premier passage n'est pas fini, sinon « À jour » ;
    Ollama « Prêt » ; Claude configuré « Prêt, sur votre accord ».
- **Priorité de la phrase d'état** [Choix du concepteur] : 1. une connexion en panne (la plus ancienne) ; 2. des mails à
  vérifier (« N mails attendent votre avis. ») ; 3. premier passage en cours (« Vos documents s'installent tranquillement. Rien
  d'urgent aujourd'hui. ») ; 4. sinon « Tout est à jour. Joliment géré. ».
- **Arrivés récemment** : une seule liste, les 5 derniers éléments arrivés dans l'appli (ordre `cree_at` décroissant), mêlant
  les mails gardés (`mail` foyer) et les documents d'origine Drive ou dépôt (`document`) ; les documents issus d'une pièce jointe
  ne sont pas listés à part (ils s'ouvrent depuis leur mail), ce qui évite les doublons [Choix du concepteur]. Origine (Mail /
  Drive / Dépôt) et durée relative (« il y a 12 min »), lien vers `/mails/[id]` ou `/documents/[id]`.
- **Vos dernières questions** : les 3 dernières questions du foyer (les deux comptes, mêmes droits) avec le début de la réponse
  (ou « Pas de réponse sûre »), lien vers `/questions`.
- **Bientôt ici** : étiquettes fixes « Factures à récupérer », « Échéances du mois », « Alertes de prélèvement ».

## 6. Composants [Choix du concepteur, noms et découpage : Builder]

Dans `src/components/jg/` : `Carte` (titre facultatif, variantes normale / douce / pointillée), `Bandeau` (dégradé vedette),
`Bouton` (primaire accent, secondaire, discret ; tailles ≥ 44 px), `Puce` (suggestions, filtres), `Pastille` (icône dans un
carré arrondi), `PointEtat` (vert / orange / gris, pulsation facultative), `Anneau` (avancement SVG animé), `Barre`
(avancement), `Compteur` (nombre qui défile, côté client, désactivé si mouvement réduit), `Onglets` (accessibles, rôle tablist),
`Etiquette`, `Interrupteur` (rôle switch), `EtatVide`, `Navigation` (barre latérale PC, barre du bas téléphone, entrée active).

## 7. Écrans

Chaque écran suit son artboard (mise en page, textes, ordre, couleurs), avec les données et actions réelles d'aujourd'hui :
- **Questions** : bandeau question, issues (réponse avec chiffres et marqueurs cliquables vers les cartes de sources, demande
  d'accord Oui/Non, pas de réponse sûre, rien trouvé, budget atteint, indisponible), indicateur « Je lis vos documents… »
  pendant l'appel, historique des questions du foyer. Textes réglementaires inchangés (demande d'accord, « Je n'ai rien
  trouvé dans vos documents. »).
- **Documents** : onglets Progression / À vérifier / Écartés pilotés par `?onglet=` ; compteurs et « À regarder » depuis
  `compterEtat` et `listerErreurs` ; listes paginées avec Garder / Écarter / Repêcher et « toujours » (actions existantes) ;
  bouton « Ajouter un document » (dépôt existant).
- **Mail / Document** : mise en page à deux colonnes de la maquette ; le passage cité n'est pas surligné en 1a (le moteur ne
  transmet pas encore la position) [Choix du concepteur] ; aperçu PDF/image existant ; étiquettes depuis les données
  disponibles (origine, type MIME ; bien quand il existera, au 1b).
- **Connexion** : visuel animé + formulaire ; messages d'erreur et de verrouillage existants.
- **Réglages** : thème à trois cartes avec aperçu, interrupteur du secours Claude + budget du mois (`etatConsommation`),
  appareils connectés (sessions actives) et « Se déconnecter de tous les appareils » (existants).

## 8. Comment on sait que c'est réussi

- Jeff compare chaque écran à son artboard sur PC et sur téléphone, en clair et en sombre : même rendu, avec les vraies données.
- Tous les tests existants passent (`pnpm verifier`, `pnpm test:e2e` pc et téléphone), sélecteurs e2e adaptés sans affaiblir
  les assertions ; nouveaux tests : `donneesAccueil` (intégration, chiffres exacts depuis un jeu connu, états des connexions),
  accueil e2e (cartes présentes, liens), mouvement réduit (aucune animation), contrastes des jetons (test unitaire des paires
  texte/fond ≥ 4,5:1).
- Aucune requête externe au chargement de l'accueil ; temps de rendu serveur de l'accueil < 300 ms sur la base de prod.

## 9. Laissé à l'implémenteur

Découpage exact des composants, noms de fichiers, valeurs fines d'espacement à ±4 px, choix CSS (classes Tailwind ou modules),
implémentation du compteur animé, ordre des tâches.
