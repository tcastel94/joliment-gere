# Joliment Géré : conception du Bloc 1 (documents, assistant, factures et fournisseurs)

> 28/11/2026, rédigé avec Jeff (Claude). Ce document **complète** la spec générale
> `docs/superpowers/specs/2026-11-28-joliment-gere-design.md`, qui reste l'autorité pour tout ce qu'il ne dit pas.
> Le Bloc 0 (socle) est livré et recetté (tag `bloc-0`).

Légende : **[Décidé]** choisi par Jeff · **[Choix du concepteur]** proposé par Claude, que Jeff peut corriger · **[Builder]** laissé à l'implémenteur.

---

## 1. Intention et pourquoi

Jeff veut que **tous les documents du foyer soient ingérés pour pouvoir leur poser des questions** en langage naturel,
depuis l'appli, sur PC comme sur téléphone, et que l'appli réponde juste, avec ses sources. Exemples : « qu'a répondu
l'étude pour Rugny ? », « quand se termine l'assurance de Chessy ? », « combien a-t-on payé d'EDF à Louvroil en 2026 ? ».

C'est la base de tout le reste : les blocs suivants (banques, alertes, courriers, dossiers) s'appuient sur des documents
collectés, compris et retrouvables. Les factures de 24 mois sont dispersées entre trois endroits : pièces jointes des mails
jmnolihome, Drive jmnolihome, et espaces clients accessibles seulement par un lien (« votre facture est disponible »).

**Changement par rapport à la spec générale [Décidé]** : l'assistant (§7.18), prévu au Bloc 6, est avancé au Bloc 1 dans
une version « questions sur les documents ». Les questions qui demandent des analyses financières restent au Bloc 6.

## 2. Découpage [Décidé]

Le Bloc 1 est livré en deux sous-blocs, chacun complet, testé et recetté avant le suivant, chacun avec son plan :

| Sous-bloc | Contenu | Critère d'acceptation |
|---|---|---|
| **1a : socle documentaire et assistant** | Paperless installé ; collecte mails, Drive, photos, dépôts manuels (historique complet puis continu) ; index vectoriel ; écran « Poser une question » (Ollama, secours Claude avec accord) | Le jeu de questions de référence (§8) obtient des réponses justes et sourcées, ou un « je n'ai pas trouvé » ; aucune réponse inventée |
| **1b : factures et fournisseurs** | Extraction structurée des factures ; fiches fournisseurs/contrats ; factures attendues « à récupérer » ; file « À vérifier » ; questions chiffrées calculées en SQL | Les factures des 24 derniers mois sont ingérées ou listées « à récupérer » ; aucune facture incertaine affichée comme sûre |

## 3. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Collecter **toute** la boîte jmnolihome depuis le premier mail (corps et pièces jointes) et **tout** le Drive jmnolihome :
  les deux servent uniquement au foyer [Décidé]. Seuls les publicités et newsletters sont écartés.
- Collecter les photos et scans pris au téléphone, et les PDF déposés à la main.
- Répondre aux questions en citant les sources (mail ou document ouvrable en un toucher).
- (1b) Transformer chaque facture en données structurées fiables, rattachées à un fournisseur et, si possible, à un bien.

**Non-objectifs**
- Télécharger automatiquement les factures dans les espaces clients des fournisseurs (EDF, Free…) : impossible de façon
  fiable et contraire à « pas de stockage de mots de passe ». L'humain télécharge, l'appli guide et rattache.
- Modifier ou supprimer quoi que ce soit dans Gmail ou le Drive (lecture seule stricte).
- Analyses financières, conseils, catégorisation bancaire (blocs 2, 3 et 6).
- Envoyer des mails (Bloc 4).

**Anti-objectifs (échec même si « ça marche »)**
- Une réponse inventée, ou affirmée sans source, ou un chiffre présenté comme sûr alors qu'il vient d'une extraction douteuse.
- Une donnée envoyée à Anthropic sans que l'utilisateur l'ait accepté pour cette question (sauf réglage explicite, §6).
- Un document perdu en silence : chaque mail et chaque fichier est soit indexé, soit écarté de façon visible, soit en erreur
  visible.
- Morgane doit ouvrir Paperless, un terminal ou Gmail pour se servir de l'assistant.

## 4. Contraintes

Héritées de la spec générale et du Bloc 0 (CLAUDE.md) : stack, conventions (pnpm, Drizzle, timestamptz, centimes, `fetch`
natif, upserts), `exigerSession()` partout, journal d'audit, secrets chiffrés AES-256-GCM, aucun secret ni donnée réelle
dans le dépôt, tâches idempotentes rattrapées après un jour rouge.

Spécifiques au Bloc 1 :
- **Matériel** : Ollama et Paperless tournent sur le NAS Unraid (RTX 3060, 12 Go). Modèles présents au 28/11/2026 :
  `qwen3.5:9b` (texte et images) et `gemma4:e4b`. La carte est partagée entre extraction, embeddings et réponses : le premier
  passage sur l'historique peut prendre longtemps et ne doit pas bloquer l'assistant au-delà du raisonnable.
- **Gmail** : IMAP avec mot de passe d'application (spec §5) ; lecture seule (`EXAMINE`, jamais de drapeau modifié).
- **Drive** : copie à sens unique, jamais d'écriture côté Drive ; attention à l'expiration à 7 jours des jetons d'une appli
  OAuth Google en mode « test » (spec §9).
- **Téléphones** : au moins un iPhone. Sur iOS, une PWA ne peut pas apparaître dans le menu « Partager » ; la prise de photo
  passe donc par un bouton dans l'appli (sélecteur de fichier avec appareil photo).
- **Jour rouge** : NAS et clawhost sont éteints ensemble ; il n'y a pas de cas « appli allumée, NAS éteint » prévu, mais un
  NAS qui redémarre plus lentement que clawhost doit être supporté (attente bornée, rattrapage).
- **Pas de données réelles dans les tests** : jeux de test anonymisés ou fabriqués ; les questions de référence réelles
  (§8) vivent hors du dépôt.

## 5. Approches considérées [Décidé : 2]

| | Approche | Pour | Contre |
|---|---|---|---|
| 1 | **Tout par Paperless** : Paperless relève les mails entiers (.eml), le Drive et les photos ; le worker indexe depuis Paperless | Un seul chemin d'entrée ; un identifiant Paperless par élément | Le mail devient un fichier : expéditeur, fil, date de réponse peu exploitables ; le Bloc 3 (événements : rejets, relances, DocuSign) devrait relire les mails |
| **2 ✅** | **Paperless pour les fichiers, notre worker pour les mails** : le worker lit tous les mails en IMAP et les range dans notre base ; les fichiers (pièces jointes, Drive, photos, dépôts) vont dans Paperless (OCR, archivage) ; tout est indexé au même endroit | Conforme à la spec §7.1 ; mails structurés exploitables par l'assistant puis par les événements du Bloc 3 | Deux chemins d'entrée à fiabiliser ; lien pièce jointe ↔ mail à maintenir |
| 3 | Tout sur mesure, sans Paperless | Un seul système | Écarté : la spec a tranché (approche A), l'OCR maison est la partie la plus fragile |

## 6. Ce qui est décidé sur le « comment »

### 6.1 Collecte
- **Mails** : le worker relève la boîte jmnolihome en IMAP, lecture seule, **historique complet** puis en continu, avec
  reprise exacte (`UIDVALIDITY` + dernier UID) [Choix du concepteur]. Dossier relevé : **`[Gmail]/Tous les messages`**
  (« All Mail »), qui contient chaque mail une seule fois, **envoyés compris** (ce que nous avons répondu compte) ; **Spam et
  Corbeille exclus**. Les libellés Gmail sont lus (`X-GM-LABELS`) et conservés comme métadonnées ; l'identifiant stable d'un
  mail est `X-GM-MSGID` [Choix du concepteur]. Chaque mail est enregistré dans notre base
  (expéditeur, destinataires, date, objet, fil, corps texte). Les pièces jointes sont envoyées par le worker à Paperless via
  son API, et le lien mail ↔ document est conservé [Choix du concepteur] : Paperless ne lit donc **pas** la boîte lui-même,
  ce qui supprime le piège « mail déjà lu = ignoré » et les doublons.
- **Drive** : copie à sens unique du Drive jmnolihome vers Paperless, en continu ; un fichier modifié dans le Drive donne une
  nouvelle version, jamais un doublon silencieux.
  - **Accès [Choix du concepteur]** : un **compte de service Google** (projet Google Cloud dédié, API Drive en lecture
    seule), auquel Jeff partage les dossiers racine du Drive jmnolihome **en « Lecteur »**. Pas de jeton OAuth qui expire
    tous les 7 jours, et l'impossibilité d'écrire est garantie par Google lui-même, pas seulement par notre code. Les
    fichiers posés directement à la racine du Drive (hors dossier) ne sont pas couverts : à ranger dans un dossier partagé.
    La clé du compte de service est un secret chiffré en base. Si l'accès tombe (partage retiré, clé révoquée), une carte
    d'alerte le signale ; aucune perte silencieuse.
  - **Périmètre [Choix du concepteur]** : tous les fichiers des dossiers partagés, sous-dossiers compris. Google Docs →
    export PDF ; Google Sheets → export XLSX (lu par Paperless via Tika) ; Slides → PDF. Images (photos de documents)
    incluses et passées à l'OCR. Vidéos, audio et archives : listés comme « non pris en charge », jamais ignorés en silence.
    « Partagés avec moi » et Drive partagés : exclus, sauf s'ils sont rangés dans un dossier partagé au compte de service.
    L'import structuré du classeur `BUDGET JMNOLI.xlsx` reste au Bloc 2 ; en 1a il est seulement indexé comme document.
- **Photos et dépôts** : bouton « Ajouter un document » (photo ou fichier) sur PC et téléphone, en un geste ; le fichier va
  dans Paperless avec l'auteur et la date.
- **Tri [Décidé : tout sauf pub et newsletters]** : Ollama classe chaque mail en « foyer » ou « pub/newsletter ». Les écartés
  ne sont pas indexés mais restent visibles dans une liste « Écartés », d'où l'on peut repêcher un élément en un geste. Un
  classement douteux part dans « À vérifier ». Une correction peut créer une règle (ex. « cet expéditeur n'est jamais une
  pub »).

### 6.2 Index
- Texte de chaque mail et de chaque document (texte OCR fourni par Paperless) découpé en fragments, chaque fragment portant
  sa source exacte (mail ou document, page si connue, date) [Choix du concepteur].
- Embeddings calculés par Ollama avec un modèle multilingue (type `bge-m3`) ; vecteurs stockés dans **notre PostgreSQL avec
  `pgvector`**, aucun service supplémentaire [Choix du concepteur]. Recherche hybride sens + mots-clés [Builder : dosage].
- Indexation idempotente : ré-indexer un élément remplace ses fragments, jamais de doublon.

### 6.3 Assistant
- Écran « Poser une question », accessible en un geste depuis l'accueil, identique pour Jeff et Morgane.
- **Ollama répond toujours en premier [Décidé]**, à partir des fragments retrouvés, et ne doit affirmer que ce que les
  fragments disent. Chaque affirmation renvoie à sa source ; un toucher ouvre le mail ou le document dans l'appli (aperçu
  servi par l'appli, Paperless jamais visible).
- **« Je n'ai pas trouvé »** est une réponse normale et préférée à une réponse incertaine.
- **Secours Claude [Décidé : uniquement si Ollama ne peut pas répondre]** : déclenché dans deux cas précis
  [Choix du concepteur] : (a) Ollama injoignable ou trop lent (≈ 60 s [Builder : seuil]) ; (b) la recherche a trouvé des
  fragments pertinents mais Ollama n'a pas pu conclure à partir d'eux. Si **aucun fragment pertinent** n'existe, la réponse
  est « Je n'ai rien trouvé dans vos documents » **sans** proposer Claude : il n'aurait rien de plus à lire et ne doit pas
  répondre de mémoire. Claude reçoit une **recherche élargie** (plus de fragments que ceux donnés à Ollama, sa fenêtre de
  contexte le permet), mais toujours uniquement des fragments retrouvés. L'appli **demande alors l'accord** :
  « La réponse locale n'est pas possible. Demander à Claude ? Les extraits concernés seront envoyés à Anthropic. [Oui] [Non] ».
  Seuls la question et les fragments retenus partent. [Choix du concepteur] Un réglage par utilisateur permet d'autoriser
  le secours automatique ; il est **désactivé par défaut**. Plafond mensuel de dépense API avec alerte (spec §8).
- **Chiffres** : la règle de la spec s'applique, l'IA ne calcule jamais un chiffre affiché. En 1a, l'assistant cite ce que
  disent les documents (« la facture de mars indique 84,20 € ») mais n'additionne pas. En 1b, les questions chiffrées sont
  calculées en SQL sur les factures extraites et vérifiées, puis rédigées ; si des factures concernées sont « À vérifier »,
  la réponse le dit.
- **Priorité de la carte graphique [Choix du concepteur]** : une question posée passe **toujours devant** le travail de fond
  (classement, extraction, embeddings de l'historique), qui se met en pause le temps de la réponse. Le premier passage sur
  l'historique traite d'abord les 24 derniers mois, puis remonte le temps ; sa progression est visible (« 3 200 mails sur
  8 000 indexés »). Le volume réel (mails, fichiers) est mesuré à la première connexion ; aucune durée maximale n'est
  imposée au premier passage. Si la carte ne suffit pas, le tri pub/newsletter peut passer par des règles simples (en-têtes
  `List-Unsubscribe`, expéditeurs connus) avant Ollama [Builder].
- Chaque question est tracée (auteur, date, sources utilisées, modèle qui a répondu, envoi ou non à Anthropic) [Choix du
  concepteur], sans écrire le contenu dans les journaux système.

### 6.4 Factures et fournisseurs (1b)
- Pour chaque document qui ressemble à une facture, Ollama extrait : fournisseur, date, période, montant TTC (centimes),
  n° client/contrat, bien concerné, échéance. Sortie validée par JSON schema ; sous le seuil de confiance → « À vérifier ».
- **Factures « derrière un lien » [Choix du concepteur, accepté dans la conversation]** : un mail « votre facture est
  disponible » crée une **facture attendue** (fournisseur, date, montant si présent dans le mail) et une carte « Facture EDF
  de novembre à récupérer » avec un bouton vers l'espace client. Le PDF déposé ensuite dans l'appli est rattaché à la facture
  attendue. Sur l'historique, l'appli produit la liste des PDF à aller chercher.
- **Biens [Choix du concepteur]** : 1b crée une table `bien` minimale (nom, adresse facultative, statut actif) et un petit
  écran pour la remplir (environ 10 biens, liste réelle saisie par Jeff ou Morgane, jamais dans le dépôt). Le Bloc 5 enrichira
  cette table, sans la recréer. Une facture dont le bien est incertain part dans « À vérifier ».
- Fiches fournisseurs/contrats créées automatiquement à la première facture, **validées par un humain** (spec §7.2).
- File « À vérifier » : un écran unique, chaque élément corrigeable ou validable en un ou deux gestes ; une correction peut
  créer une règle.

## 7. Données (esquisse) [Builder : schéma détaillé]

`mail` (boîte, UID, fil, expéditeur, date, objet, corps, statut de tri), `piece_jointe` (mail → document), `document` (id
Paperless, origine : mail / Drive / photo / dépôt, auteur, version), `fragment` (source, position, texte, vecteur),
`question` (auteur, texte, réponse, sources, modèle, envoi externe oui/non), `regle_tri`, puis en 1b `fournisseur`,
`contrat`, `facture` (document, montant en centimes, confiance, statut), `facture_attendue`, `element_a_verifier`.
Toutes les dates en `timestamptz`.

## 8. Comment on sait que c'est réussi

- **Questions de référence** : avant la recette de 1a, Jeff et Morgane écrivent une vingtaine de vraies questions avec la
  réponse attendue et le document qui la prouve. Elles sont stockées **hors du dépôt** (données réelles). Un script les
  rejoue **avec Ollama seul** (aucun appel à Anthropic) et note : réponse juste et sourcée, « je n'ai pas trouvé », ou
  réponse fausse [Choix du concepteur]. Une seule réponse fausse affirmée avec assurance fait échouer la recette ; au moins
  les trois quarts des questions doivent obtenir une réponse juste et sourcée. Le secours Claude est vérifié à part, à la
  main, sur quelques questions.
- **Zéro perte** : à la fin du premier passage, le nombre de mails de `[Gmail]/Tous les messages` = indexés + écartés + en
  erreur visible ; idem pour les fichiers des dossiers Drive partagés = indexés + non pris en charge + en erreur visible.
- **1b** : 24 mois de factures ingérés ou « à récupérer » ; un échantillon contrôlé à la main montre zéro montant faux non
  signalé.
- Tests automatiques sur jeux anonymisés : reprise IMAP après coupure, aucun doublon après re-passage, Drive jamais modifié,
  secours Claude jamais appelé sans accord, refus d'affirmer sans source.

## 9. Laissé à l'implémenteur

Déploiement exact de Paperless sur l'Unraid (conteneurs, Redis, Tika/Gotenberg, OCR français), choix et taille des modèles
d'embeddings et de réponse, taille de la recherche élargie donnée à Claude, taille des fragments, dosage de la recherche hybride, seuils de confiance initiaux,
bibliothèque IMAP et client Drive (API Drive avec compte de service, §6.1), format de l'aperçu des documents.
