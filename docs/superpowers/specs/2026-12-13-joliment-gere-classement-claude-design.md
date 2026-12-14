# Joliment Géré : classement des paiements par carte et des prélèvements par Claude

Conception courte, amendement au Bloc 2 (§9.1 bis de `2026-12-03-joliment-gere-bloc2-comptes-design.md`).
Statut : **approuvée par Jeff le 14/12/2026**. Plan : `docs/superpowers/plans/2026-12-14-joliment-gere-classement-claude.md`.
Écart avec le texte ci-dessous, relevé à l'implémentation : l'essai à blanc `--claude` ne regarde pas
`JG_CLASSEMENT_CLAUDE` (le drapeau de la commande est l'intention), pour pouvoir mesurer avant d'activer.
Ajouts de la relecture du code : un groupe qui contient une ligne du classeur historique (libellé saisi à la main) ne
part jamais chez Claude ; un lot facturé sans résultat n'est pas renvoyé à Claude avant le redémarrage du worker.

Légende : **[Décidé]** = décidé par Jeff · **[Proposition]** = à valider avec Jeff · **[Builder]** = libre à
l'implémenteur.

## 1. Pourquoi

Premier passage réel du classement par l'IA locale (11/12/2026, `qwen3.5:9b`) : plus de la moitié des groupes sont
rangés en « Achats divers » ou « Divers », et 73 % des 60 groupes les plus fournis. Une consigne plus détaillée et la
réflexion du modèle n'ont rien changé. Le petit modèle local ne connaît pas assez d'enseignes françaises : chaque
commerçant inconnu tombe dans le fourre-tout, et chaque groupe du fourre-tout est un geste de relecture pour Jeff ou
Morgane.

But : que la liste « Classé par l'IA, à relire » contienne nettement moins de groupes « Achats divers », sans rien
changer au geste de relecture.

## 2. Ce qui est décidé

- **[Décidé, 13/12/2026]** Les libellés des **paiements par carte et des prélèvements** peuvent être envoyés à Claude
  (API Anthropic) pour être classés. Cela lève, pour ces deux familles seulement, la règle du §9.1 bis « des libellés
  bancaires ne sortent pas du réseau local ».
- **[Décidé, 13/12/2026]** Les **virements, les chèques** et tout le reste restent classés par Ollama, sur le réseau
  local : leurs libellés portent des noms de personnes.
- **[Décidé, inchangé]** Aucun montant, aucun numéro de compte, aucune date ne sort. L'IA choisit une catégorie dans la
  liste de la base, n'en crée pas, ne reçoit jamais « Transfert interne ». L'humain garde la main sur tout.

## 3. Objectifs, hors périmètre, ce qui serait un échec

**Objectifs**

- Moins de groupes en « Achats divers » et « Divers » pour les cartes et les prélèvements, mesuré par un essai à blanc
  avant toute bascule.
- Aucun changement pour l'utilisateur : même écran de relecture, mêmes certitudes (« Sûr », « Assez sûr », « Peu sûr »).
- Une dépense bornée par le plafond mensuel qui existe déjà.

**Hors périmètre**

- Regrouper les libellés d'un même commerçant, valider en masse : pistes distinctes, à reprendre après mesure.
- Utiliser le jeton de connexion de l'abonnement claude.ai dans l'appli (interdit par les conditions d'Anthropic).
  L'appli garde une **clé API** (`anthropic.cle_api`), celle de la Console liée à l'abonnement si Jeff le souhaite.
- Changer le modèle ou la consigne d'Ollama.

**Ce qui serait un échec, même si « ça marche »**

- Un libellé de virement ou de chèque qui part chez Claude.
- Un classement bloqué parce que Claude est injoignable, refusé ou hors budget.
- Un dépassement du plafond mensuel, ou une dépense non comptée.

## 4. Approches

| Approche | Principe | Pour | Contre |
|---|---|---|---|
| **A. Claude d'abord pour les familles permises (retenue)** | La tâche sépare les groupes : cartes et prélèvements vont à Claude, le reste à Ollama. Claude indisponible : Ollama prend le lot. | Simple : un aiguillage en tête de tâche. Meilleure qualité sur tout ce qui est permis. | Tous les libellés de carte et de prélèvement sortent, même ceux qu'Ollama aurait reconnus. |
| B. Ollama d'abord, Claude en second avis | Ollama classe tout ; seuls ses « Achats divers », « Divers » et « Peu sûr » sont redemandés à Claude. | Moins de libellés sortent. | Les mesures du 11/12 montrent que les trois quarts repartiraient quand même ; les erreurs « Assez sûr » d'Ollama restent ; deux appels par lot. |
| C. `claude -p` avec l'abonnement | Le worker lance Claude Code connecté au compte de Jeff. | Tire sur l'abonnement. | Binaire et session de connexion à garder dans le conteneur : fragile à exploiter. |

**A est retenue** [Proposition] : c'est la plus simple à maintenir, et le gain de confidentialité de B est faible au
vu des mesures.

## 5. Conception

### 5.1 Aiguillage par famille de libellé

- Une fonction pure `familleLibelle(libelleNormalise)` renvoie `carte`, `prelevement` ou `autre`, d'après les
  **premiers mots** du libellé normalisé (mots bancaires génériques : `CARTE`, `CB`, `PAIEMENT`, `PRLV`,
  `PRELEVEMENT`…).
- **Liste blanche, pas liste noire** : seul un libellé reconnu comme carte ou prélèvement peut sortir. Un libellé de
  forme inconnue est `autre` et reste local. C'est le principe d'un pare-feu en « tout fermé sauf ».
- La liste exacte des préfixes dépend de la banque : **[Builder]**, à caler sur les compteurs du script
  `mesure-a-relire.sh` (partie 2, familles) lancé par Jeff. Si la famille « autre » pèse lourd dans le fourre-tout, la
  liste est à compléter avant la bascule.

### 5.2 Ce qui est envoyé à Claude

- La même consigne qu'à Ollama (`consigneIa`) : le foyer en une phrase, la liste des catégories et des biens.
- Pour chaque groupe : le sens et le **libellé normalisé** (majuscules, sans chiffres), pas le libellé d'origine. Les
  quatre derniers chiffres de la carte et les dates ne sortent donc pas. **[Proposition]**
- Même schéma de réponse (catégorie, bien, certitude), revérifié par le code comme aujourd'hui.

### 5.3 Activation

- Variable d'environnement **`JG_CLASSEMENT_CLAUDE`**, absente ou `0` par défaut : rien ne sort. À `1`, l'aiguillage
  est actif, à condition qu'une clé `anthropic.cle_api` soit enregistrée. **[Proposition]**
- Pourquoi une variable et pas un réglage dans l'écran : c'est une décision du foyer, prise une fois par Jeff, et non
  un choix par utilisateur. Elle se pose dans `joliment.env` comme les autres branchements, sans migration ni écran.
- Modèle : variable **`JG_CLAUDE_MODELE_CLASSEMENT`**, par défaut celui de l'assistant (`JG_CLAUDE_MODELE`). Un
  modèle plus petit suffit sans doute pour reconnaître des enseignes ; l'essai à blanc permet de comparer.
  **[Builder]** pour le choix par défaut, tarifs vérifiés au moment du plan.

### 5.4 Budget

- Le plafond mensuel existant (`JG_PLAFOND_CLAUDE_MICRODOLLARS`) couvre aussi le classement : vérifié **avant chaque
  appel**, consommation ajoutée après, y compris pour un appel facturé qui échoue (comme le moteur de l'assistant).
- Plafond atteint : le lot part chez Ollama. L'assistant et le classement partagent donc le même budget ; l'alerte à
  80 % des réglages reste la seule alerte.
- Le coût est compté au tarif déjà codé (`coutMicrodollars`), même avec un modèle moins cher : on surestime, on ne
  dépasse jamais. Un tarif par modèle est possible plus tard. **[Proposition]**

### 5.5 Pannes et replis

| Situation | Comportement |
|---|---|
| Claude injoignable, clé refusée, quota | Le lot est classé par Ollama, dans le même passage. |
| Claude refuse ou répond hors schéma | Idem ; la consommation est comptée. |
| Ollama aussi indisponible | Comme aujourd'hui : rien n'est écrit, les opérations attendent dans « À classer ». |
| Variable absente ou clé absente | Comportement actuel, à l'identique. |

### 5.6 Traçabilité

- Le journal du worker et l'audit `comptes.classement_ia` gagnent un compteur : groupes classés par Claude dans le
  passage. Compteurs seulement, jamais un libellé.
- La règle posée reste d'origine `ia` avec sa certitude : aucune migration. **[Proposition]**

### 5.7 Essai à blanc et bascule

- `jg:classement-ia-essai --claude [--limite N]` : rejoue les groupes non relus des familles permises avec Claude et
  affiche le même bilan qu'aujourd'hui. **Il n'écrit aucune règle ni opération, mais il dépense** : la consommation est
  comptée dans le plafond, et la commande l'annonce avant de partir.
- Bascule, une fois l'essai jugé meilleur : poser la variable, redémarrer le worker, puis appliquer la procédure
  « Refaire passer l'IA » de `docs/exploitation.md` (les groupes déjà relus ne sont pas touchés). Une variante de cette
  procédure, limitée aux groupes « Achats divers » et « Divers », sera documentée.

### 5.8 Tests

- **Le test qui compte** : avec un faux client Claude qui enregistre ce qu'il reçoit, un lot mêlant cartes,
  prélèvements, virements, chèques et libellés de forme inconnue ne lui transmet que les deux premières familles.
- Variable absente : le faux client n'est jamais appelé.
- Plafond atteint, panne, refus, réponse hors schéma : repli sur Ollama, consommation comptée quand elle est due.
- Le libellé transmis ne contient aucun chiffre.

### 5.9 Documents à mettre à jour avec le code

`2026-12-03-…-bloc2-comptes-design.md` (§9.1 bis, « approches écartées »), `CLAUDE.md` (paragraphe Comptes et partage
du travail entre IA), `docs/exploitation.md` (partie 4 bis, variables), `deploy/env/joliment.env.exemple`,
`docs/recette/bloc-2a.md`.

## 6. Laissé à l'implémenteur

- La liste des préfixes de chaque famille et la taille des lots envoyés à Claude.
- La forme exacte du client (réutiliser `creerClientClaude` avec un schéma générique plutôt que le dupliquer).
- Le nom des compteurs dans l'audit.

## 7. Questions ouvertes pour Jeff

1. Les crédits API inclus dans l'abonnement couvrent-ils un appel direct à l'API ? À vérifier dans la Console. Sans
   effet sur la conception : seule la facture change.
2. La sortie de `mesure-a-relire.sh` sur clawhost, pour caler la liste des préfixes.
