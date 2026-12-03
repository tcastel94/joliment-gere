# Joliment Géré : bons plans (codes, bons d'achat et promotions utiles lus dans les mails)

> 03/12/2026, rédigé avec Jeff (Claude). Complète la spec générale `docs/superpowers/specs/2026-11-28-joliment-gere-design.md`
> et la conception du Bloc 1 (`2026-11-28-joliment-gere-bloc1-design.md`, tri des mails). L'interface suit les conventions de
> la refonte (`2026-11-29-joliment-gere-refonte-interface-design.md`, direction A).

Légende : **[Décidé]** choisi par Jeff · **[Choix du concepteur]** proposé par Claude, corrigeable · **[Builder]** libre.

## 1. Intention et pourquoi

Des mails comme « Votre code Courses U » contiennent de l'argent que le foyer laisse filer : personne ne s'en souvient au
moment de payer, et aujourd'hui l'appli les range avec les publicités (onglets « À vérifier » ou « Écartés »). **But** : que
l'appli repère ces avantages, les montre au bon endroit et rappelle ceux qui vont expirer, pour **faire des économies**.
Courses U n'est qu'un exemple : la fonction doit couvrir les cas du même genre sans réglage par enseigne.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Repérer dans les mails récents classés « écarté » ou « à vérifier » les **bons plans** (§3) et en extraire l'enseigne, le
  code ou le bon, l'avantage et la date limite.
- **Temps 1 [Décidé]** : une carte « Bons plans » sur l'accueil et une page qui les liste, avec copie du code en un geste.
- **Temps 2 [Décidé]** : une alerte pour les bons plans qui expirent bientôt. **Hors de ce document** : conçue à part, une
  fois le temps 1 en service et le volume réel connu (§9).
- Une **liste d'enseignes suivies** que le foyer alimente en un geste (§3).

**Non-objectifs**
- Pas d'extension de navigateur **[Décidé]** : elle ne voit ni l'appli mobile de l'enseigne ni le passage en caisse.
- Pas d'application automatique d'un code, pas de visite ni d'aspiration des sites marchands.
- Pas de changement du tri des mails (`src/lib/mails/tri.ts`, tâche `tri-mails`) : mêmes catégories, même consigne, mêmes
  statuts. La recette du Bloc 1a n'est pas remise en cause.
- Pas d'appel à Claude : la lecture est faite par Ollama seul. Un mail publicitaire ne part jamais chez Anthropic.
- Les mails écartés ne deviennent pas consultables par l'assistant (Questions) : l'indexation ne change pas.

**Anti-objectifs (échec même si « ça marche »)**
- Un code, un montant ou une date **inventé ou déformé** affiché comme réel (§5, garde).
- Une carte qui devient une seconde boîte à publicités : trop d'entrées, plus personne ne la lit (§3, §6).
- Un code, un montant ou le nom d'une enseigne écrit dans les journaux.
- Une page ou une action sans `exigerSession()` ; un bon plan mis en cache par le service worker.

## 3. Ce qui compte comme un bon plan [Décidé]

**Règle étroite, pour tous les expéditeurs** : seulement ce qui est **au foyer et utilisable tel quel**.

| Type (`type`) | Exemple | Compte ? |
|---|---|---|
| `code` | code promo personnel ou nominatif, code gagné à un jeu | oui |
| `bon_achat` | bon d'achat, chèque cadeau, avoir | oui |
| `cagnotte` | cagnotte ou points de fidélité qui expirent | oui |
| `remboursement` | remboursement, geste commercial ou offre de remboursement à réclamer | oui |
| `promotion` | promotion générale sans code (« -20 % ce week-end ») | **seulement** pour une enseigne suivie |
| (aucun) | newsletter, sélection de programmes, vote, enquête | non |

**Enseignes suivies** : pour quelques enseignes choisies par le foyer, **toutes** leurs promotions remontent (type
`promotion` compris). Une enseigne est identifiée par le **domaine de l'expéditeur**, avec la même règle de sous-domaine que
les règles de tri (`exemple.test` couvre `news.exemple.test`, jamais `contreexemple.test`). **[Choix du concepteur]** On
enregistre le domaine **complet** de l'expéditeur, tel que le donne `domaineDe()` : pas de calcul de domaine racine ni de
liste de suffixes publics (une enseigne qui écrit depuis deux sous-domaines se suit deux fois). Le bouton affiche le domaine
qui sera suivi (« Suivre news.exemple.test »), pour qu'un domaine de routeur partagé entre plusieurs marques se voie avant
de cliquer. Le nom affiché de l'enseigne suivie vient du nom d'expéditeur du mail. **[Choix du concepteur]** Pas
d'écran de configuration à remplir : un bouton « Suivre cette enseigne » sur un bon plan et sur la page d'un mail écarté ou à
vérifier ; la liste est visible dans Réglages, où l'on peut retirer une enseigne.

## 4. Approches

Trois façons de construire ont été comparées avec Jeff.

1. **Élargir le tri existant** : l'IA du tri répond aussi « bon plan » et extrait le code dans le même appel. Un seul passage
   par mail, mais on modifie le tri en pleine recette du Bloc 1a (résultats à revalider) et les mails déjà écartés ne sont
   jamais relus.
2. **Une tâche à part, après le tri** : le tri ne change pas ; une nouvelle tâche relit les mails récents écartés ou à
   vérifier avec une consigne dédiée. Indépendante, rejouable sur l'existant, sans effet sur le reste en cas de panne ; coûte
   un second appel à Ollama pour certains mails.
3. **Sans IA, par motifs** : mots-clés et expressions régulières. Instantané, mais chaque enseigne écrit à sa façon : on
   couvrirait Courses U et on raterait la suivante.

**Retenue [Décidé] : la 2, avec le filtre de la 3 en amont** pour ne pas faire relire des dizaines de milliers de newsletters
à la carte graphique.

## 5. Fonctionnement

### 5.1 Tâche `bons-plans` (worker)

Nouvelle tâche du planificateur, à côté de `tri-mails`, avec les mêmes garanties (lire l'en-tête de
`src/worker/planificateur.ts` et celui de `src/worker/taches/tri-mails.ts`) : idempotente, une transaction par mail,
`attendreIaLibre` avant chaque appel (une question posée dans l'appli passe toujours avant), une panne franche d'Ollama ne
compte **aucun** essai et fait échouer le passage avec un message fixe (« Ollama injoignable : lecture des bons plans
reportée »), un délai dépassé ou une réponse illisible compte un essai pour ce mail (3 essais → le mail est marqué lu sans bon
plan, jamais bloquant). Comme `tri-mails`, elle est toujours active (Ollama a une adresse par défaut) et échoue avec son
message fixe s'il est injoignable. Intervalle et taille de lot : **[Builder]** (ordre de
grandeur : 10 minutes, 100 appels IA au plus par passage).

Mails candidats : `statut` ∈ (`ecarte`, `a_verifier`), `date_mail` de moins de **90 jours [Choix du concepteur]**, pas encore
lus par cette tâche. Un mail « foyer » n'est jamais lu par cette tâche.

Pour chaque candidat, dans l'ordre :

1. **Filtre sans IA.** Le mail passe à l'étape 2 si son expéditeur appartient à une enseigne suivie, **ou** si son objet ou
   son texte contient un mot d'une liste fixe (« code », « bon d'achat », « chèque cadeau », « avoir », « cagnotte »,
   « points », « remboursement », « offert », « coupon »… liste exacte **[Builder]**, insensible à la casse et aux accents).
   Sinon il est marqué lu, sans appel à l'IA.
2. **Lecture par Ollama** de l'expéditeur, de l'objet et du début du texte (longueur **[Builder]**), avec une consigne dédiée
   qui reprend le tableau du §3 et précise si l'enseigne est suivie. Réponse validée par un schéma (zod) :
   `{ bons_plans: [{ enseigne, type, code | null, avantage, expire_le | null, confiance }] }`. Liste vide = pas de bon plan.
   Un mail peut contenir plusieurs bons plans.
3. **Garde anti-invention** (même esprit que la garde des chiffres de l'assistant), appliquée par le code, pas par l'IA :
   - `code` : doit figurer **mot pour mot** dans l'objet ou le texte du mail (comparaison après normalisation des espaces) ;
   - `avantage` : chaque nombre qu'il contient doit figurer dans le mail ;
   - `expire_le` : le jour et le mois (en chiffres ou en toutes lettres) doivent figurer dans le mail ; l'année peut être
     déduite de la date du mail.
   Un élément qui échoue à la garde n'est **ni corrigé ni conservé** : sa valeur est abandonnée (colonne vide), la raison
   est notée par champ (code, avantage, date), et le bon plan est enregistré « à confirmer » (§5.2). Une valeur non vérifiée
   n'est donc jamais affichée ni copiable, même après confirmation.
4. **Écriture** en une transaction : bons plans enregistrés (upsert `ON CONFLICT`), mail marqué lu.

**Identité et doublons [Choix du concepteur]** : les relances (« N'oubliez pas votre code ») répètent le même bon plan.
- Avec un code : la clé est (domaine de l'enseigne, code). Le mail le plus récent met à jour la date limite et le mail
  d'origine.
- Sans code : la clé est (domaine de l'enseigne, type, avantage normalisé : minuscules, espaces réduits). Même mise à jour.
- Une relance ne change **jamais** le statut : un bon plan « utilisé » ou « ignoré » le reste.
- Une `promotion` renvoyée par l'IA pour une enseigne non suivie est jetée par le code.

**Sans date limite [Choix du concepteur, à confirmer par Jeff]** : un bon plan sans `expire_at` reste « en cours » **30 jours**
après la date de son mail, une `promotion` d'enseigne suivie **14 jours** ; ensuite il est « passé », comme un bon plan
expiré. Les `promotion` n'apparaissent **jamais** sur la carte de l'accueil (seulement dans la page), pour que l'accueil
reste réservé à ce qui est au foyer.

**Changement de statut du mail** : un mail repêché ou gardé (« foyer ») après lecture garde ses bons plans ; un mail
« foyer » écarté ensuite devient candidat (son marqueur est vide). `appliquerDecision` n'est pas modifié.

**Suivre une enseigne après coup** : les mails récents (90 jours) de ce domaine sont remis « à lire » pour que leurs
promotions remontent. **Retirer** une enseigne : ses bons plans de type `promotion` encore en cours passent à « ignoré ».

**Rattrapage** : au premier démarrage la tâche traite l'existant de moins de 90 jours, lot par lot ; le filtre sans IA en
élimine l'essentiel. Un bon plan déjà expiré est enregistré mais n'apparaît que dans « Passés ».

**Limite connue** : un code présent seulement dans une image du mail n'est pas lu.

### 5.2 Données

Conventions du dépôt : colonnes date/heure en `timestamptz`, identifiants en français, écritures en upsert, aucun montant en
flottant. Noms exacts et index : **[Builder]**.

- **`bon_plan`** : `mail_id` (mail d'origine), `enseigne` (nom affiché, lu dans le mail), `enseigne_domaine` (domaine de
  l'expéditeur, minuscules), `type` (§3), `code` (nullable), `avantage` (texte court **tel que lu**, par exemple
  « 10 € dès 60 € d'achats » ; aucun calcul), `expire_at` (nullable), `confiance`, `statut`, `statut_par` (utilisateur, pour
  « utilisé » et « ignoré »), dates de création et de mise à jour.
- **Statuts** : `actif` · `a_confirmer` (garde échouée, détail par champ, ou confiance < 0,85) · `utilise` · `ignore`. « Passé » n'est pas un
  statut : c'est `expire_at` dépassé, calculé à l'affichage en `Europe/Paris` (un bon plan valable « jusqu'au 15 » l'est
  jusqu'au 15 à 23 h 59).
- **`mail`** : un marqueur « lu par la tâche bons-plans » et un compteur d'essais, sur le modèle de `indexe_at` /
  `essais_index`.
- **`enseigne_suivie`** : `domaine` (unique, minuscules), `nom`, `cree_par`, `cree_at`.
- Suivre, retirer, « utilisé » et « ignoré » sont tracés par `journaliser()` (identifiants seuls dans `details`).

### 5.3 Interface

Composants de `src/components/jg/`, jetons de couleur existants, textes sans jargon, chaque action en un ou deux gestes.

**Accueil.** Une carte « Bons plans » entre les listes et « Bientôt ici » **[Choix du concepteur]**. Elle montre les **3**
bons plans `actif` non passés, hors type `promotion`, dont la date limite est la plus proche (ceux sans date ensuite), et
le total.

```
┌ Bons plans ──────────────────────────── 3 en cours ┐
│ Courses U     Code JEU-4F7K2   10 € dès 60 €       │
│               expire dans 2 jours        [Copier]  │
│ Leroy Merlin  Bon d'achat      15 €                │
│               expire le 20 déc.          [Ouvrir]  │
│                                    Tout voir →     │
└────────────────────────────────────────────────────┘
```

Aucun bon plan en cours : la carte n'est pas affichée (pas de carte vide sur l'accueil). La requête de l'accueil reste unique
et n'attend ni Ollama ni Paperless.

**Page `/bons-plans`**, atteinte par « Tout voir » ; **pas de nouvelle entrée de menu [Choix du concepteur]** (la navigation
garde ses quatre entrées). Trois onglets : « En cours », « À confirmer » (avec la raison en clair : « Le code n'a pas été
retrouvé tel quel dans le mail »), « Passés » (expirés, utilisés, ignorés). Sur chaque ligne :

- **Copier** le code (s'il y en a un) ; **Ouvrir le mail** d'origine (`/mails/[id]`) ;
- **Utilisé** et **Pas intéressé** : la ligne quitte « En cours » ; annulable depuis « Passés » ;
- **Suivre cette enseigne** / « Enseigne suivie ».
- Dans « À confirmer » : **C'est bon** (passe en cours) ou **Pas intéressé**. Le champ qui a échoué à la garde reste vide :
  à sa place, la ligne dit « à lire dans le mail » et le bouton **Copier** est remplacé par **Ouvrir le mail**. Rien n'est
  modifiable à la main.
- « Utilisé » et « Pas intéressé » valent pour le foyer entier, pas par utilisateur.

**Page d'un mail** écarté ou à vérifier : bouton « Suivre cette enseigne ». **Réglages** : section « Enseignes suivies »
(liste, bouton « Retirer »).

L'étiquette « Bientôt ici » ne change pas (factures, échéances, prélèvements : blocs suivants).

## 6. Garde-fous contre la « boîte à pubs »

- Règle étroite par défaut ; les promotions générales seulement pour les enseignes suivies (§3).
- 3 entrées au plus sur l'accueil ; le reste est derrière « Tout voir ».
- Les bons plans à confirmer ne sont **jamais** sur l'accueil.
- Un bon plan expiré disparaît seul de « En cours ».

## 7. Tests

- Unitaires : filtre sans IA, garde (code absent, nombre absent, date absente, espaces et casse), règle de domaine des
  enseignes, doublons, calcul « passé » en `Europe/Paris`.
- Intégration : tâche complète avec le faux client IA (`src/lib/ia/factices.ts`, à étendre) : panne sans essai, 3 essais,
  idempotence, mail « foyer » jamais lu, suivi d'une enseigne qui relance la lecture, colonnes en `timestamptz`.
- Bout en bout (pc et téléphone, comptes dédiés par projet) : carte de l'accueil, copie du code, « Utilisé », « À
  confirmer », « Suivre cette enseigne », aucun débordement sur téléphone.
- `pnpm verifier` passe à la fin de chaque tâche du plan.

## 8. Ordre et calendrier

1. D'abord le correctif de l'envoi à Paperless (engorgement constaté le 03/12/2026) et la **recette du Bloc 1a**.
2. Ensuite ce bloc. Son plan (`docs/superpowers/plans/`) est écrit **après** la recette du 1a, sur le `main` du moment
   (règle du dépôt : un plan s'écrit après la recette du bloc précédent), puis sa propre recette sur clawhost.
3. Sa place par rapport au Bloc 1b (factures) reste **à décider par Jeff**.

## 9. Laissé pour plus tard

- **Temps 2 : alertes** avant expiration (canal, fréquence, heure). Les notifications n'existent pas encore dans l'appli ;
  la règle « zéro envoi non voulu » s'applique à tout canal sortant.
- Lecture des codes contenus dans une image.
- Estimation des économies réalisées (demanderait de vrais montants en centimes, donc une autre extraction).
