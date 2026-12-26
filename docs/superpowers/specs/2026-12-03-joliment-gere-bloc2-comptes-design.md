# Joliment Géré : Bloc 2 (comptes, historique depuis 2019 et crédits)

> 03/12/2026, rédigé avec Jeff (Claude). Complète la spec générale `docs/superpowers/specs/2026-11-28-joliment-gere-design.md`
> (§7.3 Banques, §7.4 Dépenses, §7.19 Reprise de l'historique). L'interface suit la refonte
> (`2026-11-29-joliment-gere-refonte-interface-design.md`, direction A).

Légende : **[Décidé]** choisi par Jeff · **[Choix du concepteur]** proposé par Claude, corrigeable · **[Builder]** libre ·
**[En attente]** dépend d'une information que Jeff doit encore fournir.

## 1. Intention et pourquoi

La tenue des comptes est le sujet principal de l'appli, et rien de livré à ce jour ne la concerne. Le classeur
`BUDGET JMNOLI.xlsx` a décroché début 2024 parce que la saisie manuelle était trop lourde. **But** : que Jeff et Morgane
voient leurs entrées, leurs sorties et le détail de leurs crédits, depuis 2019 et jusqu'à aujourd'hui, **sans rien saisir
au quotidien**, et puissent comparer d'une année sur l'autre.

## 2. Ce qui change par rapport à la spec du 28/11/2026

- **Ordre des blocs [Décidé le 03/12/2026]** : le cœur du Bloc 2 passe **avant** le Bloc 1b (factures). Le rapprochement
  facture ↔ opération (§7.3 de la spec) reste après le 1b : il n'est pas dans ce document.
- **Périmètre bancaire [Décidé le 03/12/2026]** : **tout le foyer**, c'est-à-dire les comptes communs **et** les comptes
  personnels de Jeff et de Morgane, comptes d'épargne compris. **Rien de professionnel** : ni J.Prod, ni le compte pro de
  Morgane (INDY). Cela remplace « comptes communs uniquement » (§4 et §12 de la spec).
- **Détail par bien dès ce bloc [Choix du concepteur]** : la spec le plaçait au Bloc 3. Les catégories du classeur portent
  déjà le bien (« JM - Chessy Charges ») : l'historique le donne sans effort, on le garde.
- **Crédits immobiliers dès ce bloc [Décidé]** : fiche par crédit et découpage capital / intérêts / assurance.

## 3. Deux livraisons [Décidé : approche A]

| Livraison | Contenu | Dépend de |
|---|---|---|
| **2a** (ce document) | Import du classeur ; import de fichiers bancaires ; catégories, biens, règles ; écran Comptes avec vues foyer / maison / locatif et comparaison annuelle ; fiches crédit | rien d'extérieur |
| **2b** (esquisse au §12, conçue après la recette de 2a) | Synchro Enable Banking ; prélèvements à venir ; bloc « À regarder » ; analyse « moins cher » sur les crédits | 2a en service, points Enable Banking levés |

## 4. Objectifs, non-objectifs, anti-objectifs (livraison 2a)

**Objectifs**
- Charger l'historique : le grand livre du classeur de 2019 à décembre 2023, puis les exports bancaires OFX à partir de
  janvier 2024, dans la limite de ce que chaque banque laisse exporter (§7, « Trous »).
- Classer chaque opération par **catégorie** et par **bien**, par règles, sans IA ; ce qui est incertain va dans « À classer ».
- Un écran **Comptes** : entrées, sorties, résultat, détail au clic, trois vues (tout le foyer, la maison, le locatif),
  filtre par bien, comparaison d'une année sur l'autre.
- Une **fiche par crédit** (une dizaine) avec son échéancier, et le découpage de chaque mensualité.

**Non-objectifs (2a)**
- Pas de synchro bancaire, pas de prélèvements à venir, pas d'alertes ni de conseils : livraison 2b.
- Pas de rapprochement avec les factures (après le Bloc 1b). Pas d'import des onglets « Import » / « RECAP »
  (réservations : Bloc 5), « Contacts » et « Divers ».
- Pas de saisie manuelle d'opérations au quotidien. Une correction de catégorie n'est pas une saisie.

**Anti-objectifs**
- Un montant ou une opération importés de travers et affichés comme sûrs.
- Une opération comptée deux fois (deux imports qui se chevauchent) ou un virement interne compté comme dépense.
- Un mot de passe, un identifiant ou une donnée réelle (montant, libellé, nom) dans le dépôt ou dans les journaux.
  L'onglet « Divers » du classeur contient des identifiants : il n'est **jamais** lu par l'import.
- Devoir ouvrir un tableur ou un terminal pour la tenue courante (le terminal est admis pour l'import initial, fait par Jeff).

## 5. Ce que l'on sait des sources (relevé du 03/12/2026, sans lecture des contenus)

**Classeur, onglet « COMPTES »** : en haut, la liste des comptes avec leurs soldes ; à partir de la ligne 26, le grand
livre, colonnes `Année | Mois | Compte | Catégorie | Statut | Montant | Sous-Catégorie | Commentaires`.
- **Pas de date au jour** : seulement l'année et le mois.
- **Pas de libellé bancaire** : la colonne « Sous-Catégorie » est une description libre écrite à la main, pas le
  libellé du relevé. Le classeur ne peut donc pas servir à fabriquer des règles de classement (§9.1).
- Environ 4 400 lignes « Passé » de 2019 à **décembre 2023** ; environ 560 lignes « Prévisionnel » (dont tout 2024 à
  2026) ; quelques statuts divers (« OK », « CB », « Dans CB »), des variantes de casse (« passé », « PASsé »).
- 28 libellés de comptes, dont des comptes personnels et des comptes professionnels ; 128 écritures de catégories pour
  une soixantaine de catégories réelles (variantes de casse et de frappe) ; 425 lignes sans catégorie ; 167 sans
  montant ; des lignes de totaux (« TOTAL », « total mensuel ») mêlées aux données.
- Les catégories suivent presque toutes le schéma **titulaire - bien nature**, par exemple « JM - Chessy Charges » :
  titulaires `JM`, `MG`, `JF`, `JP` ; natures `Revenus`, `Charges`, `Travaux`, `Bien`, `Divers`, `PASSIF Vie`,
  `PASSIF Confort`, `ACTIF …`, `Transfert interne`, `Regul`.

**Classeur, onglet « Amort. » (corrigé le 03/12/2026 après lecture des en-têtes)** : ce n'est **pas** un échéancier de
prêt. C'est un récapitulatif de rentabilité par bien (BCR, Chessy, Magny, Louvroil) : par mois, achat, travaux, charges,
impôts, revenus locatifs et cash-flow, calculés par formules à partir du grand livre. Il n'apporte donc aucune donnée
que le grand livre n'a pas déjà, et **il n'est pas importé**. Les crédits (une dizaine) ne sont documentés que par les
tableaux d'amortissement PDF et les espaces clients des banques.

**Fichiers bancaires (échantillons déposés par Jeff le 03/12/2026, structure relevée sans lecture des contenus)** :
les quatre banques exportent en **OFX** depuis leur site web. Un fichier = un compte courant.

| Banque | Variante OFX | Encodage | Période couverte par l'export | Opérations | Solde fourni |
|---|---|---|---|---|---|
| Boursorama | 2.2 (XML) | UTF-8 | 02/01/2023 → 30/11/2026 | 4 821 | un solde de fin (`AVAILBAL` seul) |
| Caisse d'Épargne | 1.02 (SGML) | annoncé 1252 | 04/10/2024 → 02/12/2026 | 506 | un solde de fin (`LEDGERBAL`) |
| BNP | 2.02 (XML) | UTF-8 | 04/11/2025 → 01/12/2026 | 65 | un solde de fin |
| Société Générale | 1.02 (SGML) | Windows-1252 | 05/06/2026 → 01/12/2026 | 93 | un solde de fin |

Ce que ces échantillons apprennent :
- **Profondeur très inégale** : près de 4 ans chez Boursorama, 26 mois à la Caisse d'Épargne, 13 mois chez BNP, 6 mois
  à la Société Générale. Entre la fin du classeur (décembre 2023) et le début de chaque export, il y a donc un **trou**
  pour trois comptes sur quatre (§7, « Trous »).
- **Aucun fichier ne donne de solde de départ** : seulement un solde de fin, daté. Le contrôle « solde de départ +
  opérations = solde d'arrivée » sur un fichier seul est impossible (§8.2).
- Chaque opération porte un identifiant bancaire (`FITID`), unique dans les quatre fichiers, mais de nature différente
  selon la banque (numéro, identifiant aléatoire, ou chaîne fabriquée à partir de la date, du montant et du libellé).
- Des couples (jour, montant) identiques existent dans trois fichiers sur quatre, jusqu'à 8 opérations le même jour
  pour le même montant : le « rang » de l'empreinte (§8.3) est indispensable.
- Écarts à tolérer par le lecteur : dates sur 8, 14 ou 18 caractères ; montants avec ou sans signe `+` ; libellé dans
  `NAME` seul ou `NAME` + `MEMO` ; type de compte et code banque hors norme chez Boursorama.
- **Seuls quatre comptes ont été exportés**, alors que le classeur en nomme 28 : la liste des comptes encore ouverts et
  à suivre reste à établir avec Jeff **[En attente]**.

**Crédits (mêmes échantillons)** : quatre tableaux d'amortissement en PDF texte (BCR, Chessy, Louvroil, Magny ; trois
mises en page différentes, avec capital, intérêts, assurance et capital restant dû par échéance) et sept captures
d'écran des espaces clients (quatre prêts immobiliers Caisse d'Épargne, un Société Générale, deux crédits à la
consommation BNP et Boursorama). Les captures donnent exactement les champs d'une fiche : capital emprunté, capital
restant dû, mensualité, taux, dates de début et de fin. Les crédits à la consommation n'ont pas de tableau.

## 6. Données

Toutes les dates en `timestamptz`, les montants en centimes entiers signés (négatif = sortie), upserts `ON CONFLICT`.
Noms indicatifs : le schéma détaillé est **[Builder]**.

- `compte_bancaire` : banque, libellé, titulaire (`commun`, `jeff`, `morgane`), type (courant, épargne), actif.
- `bien` : nom, type (`residence_principale` ou `locatif`). Liste initiale **[corrigée par Jeff le 04/12/2026]** : BCR
  (résidence principale), Chessy, Magny (vendu, gardé pour l'historique), Beaumont, Tonnerre, Louvroil F1, Louvroil F2,
  Rugny. Chessy G1 et Chevilly, cités par la spec du 28/11/2026, n'appartiennent pas au foyer et ne sont plus gérés :
  ils ne sont pas créés. Entité minimale ici, enrichie au Bloc 5 (baux, locataires, date de vente).
- `categorie` : nom, **nature** (revenu, charge, travaux, acquisition, vie courante, confort, épargne, transfert interne,
  régularisation, divers) et **nature fiscale** facultative (§11).
- `operation` : compte, date, **précision de la date** (`jour` ou `mois`), montant, libellé d'origine, libellé normalisé,
  catégorie (nullable), bien (nullable), **état de classement** (`sur`, `a_classer`), source (`classeur`, `fichier`, plus
  tard `synchro`), import d'origine, empreinte de dédoublonnage (§8.3).
- `regle_categorisation` : condition (libellé normalisé **égal** au motif, compte, sens, fourchette de montant ; voir
  l'amendement du 04/12/2026 au §9.1), catégorie et bien attribués, origine (import du classeur, correction d'un
  utilisateur), ordre d'application.
- `import_fichier` : un enregistrement par fichier déposé ou importé : empreinte SHA-256 du fichier, type, compte,
  période couverte, lignes lues / importées / écartées par motif, résultat du contrôle par les soldes, auteur, date.
- `credit` : bien (facultatif : un crédit peut ne concerner aucun bien), banque, capital emprunté, taux, durée, date de début, différé, assurance, **état** (`a_valider`,
  `valide`), document source (lien vers `document`).
- `echeance_credit` : crédit, mois, capital, intérêts, assurance, capital restant dû, origine (`calcul` ; `document` plus tard).

**Vues maison / locatif [Choix du concepteur]** : elles se déduisent du bien (`residence_principale` → maison, `locatif`
→ locatif). Une opération sans bien appartient à la maison si sa catégorie est de nature vie courante, confort ou revenu (salaires
et autres revenus non rattachés à un bien). Sinon elle n'apparaît que dans la vue foyer, sous « Non réparti », et compte
dans « À classer » pour le bien. Pas de colonne « périmètre » à maintenir.

**Ce qui compte comme entrée ou sortie [Choix du concepteur]** : c'est une vue de trésorerie.
- Toute opération à montant positif est une entrée, toute opération à montant négatif une sortie, **sauf** les
  opérations de nature transfert interne, qui ne comptent nulle part.
- Un mouvement entre un compte courant et un compte d'épargne du foyer est un transfert interne (l'épargne est dans le
  périmètre) : il ne compte pas. La nature « épargne » est réservée aux versements vers un support hors périmètre.
- Une opération `a_classer` **compte** dans les totaux (c'est de l'argent réellement entré ou sorti), sous la ligne
  « À classer » ; elle ne disparaît jamais d'un total parce qu'elle n'est pas classée.
- La mensualité d'un crédit est une sortie pour son montant entier ; le découpage capital / intérêts / assurance est une
  information affichée, il ne retire rien du total.
- Acquisitions et travaux sont des sorties, visibles comme telles grâce à leur nature. Régularisations : comptées selon
  leur signe.

## 7. Import du classeur (une fois, par Jeff, en ligne de commande)

`pnpm jg:import-classeur <fichier.xlsx>`, sur le modèle de `jg:questions-reference` : le fichier doit être **hors du
dépôt** (code 2 sinon). Deux temps **[Choix du concepteur]** :

1. **À blanc** (par défaut) : rien n'est écrit. Le script produit un compte rendu et **deux tables de correspondance à
   valider** par Jeff, dans un fichier hors dépôt : les 28 libellés de comptes → compte de l'appli ou « exclu
   (professionnel) » ; les 128 écritures de catégories → catégorie, nature et bien. Les variantes évidentes (casse,
   espaces) sont déjà regroupées ; le reste est proposé, jamais décidé en silence.
2. **`--appliquer`**, avec les deux tables validées : import en une transaction.

Règles :
- Seules les lignes de statut « Passé » (toutes variantes de casse) sont importées. « Prévisionnel » : écartées, comptées.
  Statuts divers (« OK », « CB », « Dans CB », 8 lignes en tout) : **[Choix du concepteur]** **non importées** et
  listées dans le compte rendu à blanc, où Jeff indique ligne par ligne s'il faut les prendre. Raison : une ligne
  « Dans CB » peut être le détail d'un débit de carte déjà présent, et l'importer la compterait deux fois.
- Lignes de totaux, lignes sans montant, comptes exclus : écartées, comptées par motif.
- Ligne sans catégorie : importée, état `a_classer`.
- Date : premier jour du mois, précision `mois`. L'interface n'affiche jamais un jour pour ces opérations.
- Catégorie « Transfert interne » et régularisations entre comptes : nature transfert interne (§9.2).
- **Idempotent** : relancer l'import remplace les opérations de source `classeur` (même transaction), sans toucher aux
  autres ni aux corrections faites depuis dans l'appli sur des opérations d'autres sources. Une correction faite sur une
  opération du classeur est conservée si la ligne d'origine est inchangée **[Builder : mécanisme]**.
- Le compte rendu final donne, par année : lignes lues, importées, à classer, écartées par motif, et les totaux entrées /
  sorties, que Jeff compare à son classeur. **Critère : la somme importée par année et par compte égale celle du
  classeur pour les mêmes lignes, au centime.**
- Onglet « Amort. » : non importé (§5).

**Bascule [Choix du concepteur]** : le classeur fait foi **jusqu'à décembre 2023 inclus** ; les fichiers bancaires
prennent le relais **à partir de janvier 2024**. L'import d'un fichier bancaire ignore les opérations antérieures à la
bascule pour un compte déjà couvert par le classeur (cas de l'export Boursorama, qui commence en janvier 2023). Raison :
sans date au jour, on ne peut pas reconnaître de façon sûre la même opération dans les deux sources.

**Trous entre le classeur et les exports [Proposition, à trancher par Jeff]** : avec les exports du 03/12/2026, il
manque janvier à septembre 2024 pour la Caisse d'Épargne, janvier 2024 à octobre 2025 pour BNP, janvier 2024 à mai 2026
pour la Société Générale. Trois façons de faire :
1. **(Recommandé pour 2a)** livrer avec l'OFX seul et **montrer le trou** : chaque compte connaît sa période couverte,
   et toute année ou tout mois où un compte suivi n'est pas couvert est marqué « incomplet » avec le nom du compte
   manquant, y compris dans la comparaison annuelle. Aucun total n'est présenté comme complet s'il ne l'est pas.
2. Combler ensuite avec les **relevés mensuels PDF** officiels (disponibles sur plusieurs années dans les espaces
   clients) : un lecteur par banque, soit trois lecteurs, admis uniquement avec contrôle par les soldes (un relevé PDF
   donne, lui, un solde de départ et un solde d'arrivée). C'est un lot à part, décidé après la recette de 2a.
3. Combler à la main dans le classeur pour 2024 : non retenu, c'est le travail que l'appli doit supprimer.

**Règle du mois incomplet (amendement du 03/12/2026)** : la couverture se compte **au jour**, pas au mois. Un compte
suivi couvre un jour si le classeur le couvre (du 1er du mois de sa première ligne au 31/12/2023) ou si un import
réussi le contient (du premier au dernier jour de l'export, bornes incluses). Un mois n'est complet que si **chacun de
ses jours** est couvert pour chaque compte suivi, depuis le début du suivi du compte et jusqu'à sa clôture ou
aujourd'hui. Un mois couvert **en partie** est donc incomplet, **y compris le mois du premier jour d'un export** :
un export qui commence le 15 laisse les jours du 1er au 14 sans couverture, et le mois est marqué incomplet avec le nom
du compte. Seule exception, le compte créé par son premier export : son suivi commence à sa première opération, et les
jours d'avant ne lui manquent pas. **Amendement du 04/12/2026 (revue finale, I-5)** : le jour du dépôt n'est
jamais compté couvert, même si l'export annonce ce jour pour fin (la journée n'est pas finie) : la couverture d'un
import s'arrête au plus tard à la veille du dépôt, en heure de Paris.

Dès maintenant, sans attendre l'appli : **refaire un export OFX par compte avant que la fenêtre de chaque banque ne
glisse** (tous les trois mois pour la Société Générale), et conserver les fichiers hors dépôt. Un mois sorti de la
fenêtre n'est plus récupérable qu'en PDF.

## 8. Import de fichiers bancaires (dans l'appli)

### 8.1 Parcours
Écran Comptes → « Ajouter un relevé » → dépôt d'un ou plusieurs fichiers (le compte est reconnu, §8.2). L'appli affiche ensuite, par
fichier : période, nombre d'opérations ajoutées, déjà connues, à classer, et le résultat du contrôle. Deux gestes.

### 8.2 Formats **[Décidé d'après les échantillons du 03/12/2026]**
- **OFX uniquement en 2a** : les quatre banques le fournissent. **Un seul lecteur**, qui accepte les deux variantes
  (1.x en SGML, sans balises fermantes ; 2.x en XML) et les encodages UTF-8 et Windows-1252, et tolère les écarts
  listés au §5. Pas de lecteur CSV. Le PDF n'est pas dans 2a (§7, « Trous », option 2).
- Le compte est **reconnu par le numéro contenu dans le fichier** : au premier dépôt d'un compte inconnu, l'appli
  demande à quel compte l'associer (ou d'en créer un) ; ensuite le choix du compte disparaît du parcours. Un fichier
  déposé sur le mauvais compte est refusé. Le numéro est stocké comme les autres données, jamais écrit dans un log.
- Un fichier qui n'est pas un OFX lisible, ou qui contient plusieurs comptes, est refusé avec un message clair ; rien
  n'est deviné. Les jeux de test sont des OFX **fabriqués**, un par variante ; aucun fichier réel dans le dépôt.

**Contrôle par les soldes [Choix du concepteur, remplace le contrôle « départ + opérations = arrivée »]** : un OFX ne
donne qu'un solde de fin, daté. L'appli enregistre ce solde à chaque import (`import_fichier`), et contrôle **d'un
import au suivant** : solde connu à la date A + somme des opérations enregistrées entre A et B = solde annoncé à la
date B, au centime. Conséquences :
- Le **premier** import d'un compte ne peut pas être contrôlé ; le compte rendu le dit (« solde enregistré, pas encore
  de point de comparaison »).
- Si le contrôle échoue, **aucune opération du fichier n'est importée d'office** : le message donne l'écart (avec son
  sens) et propose deux suites, « Annuler » ou « Importer quand même ». Confirmé, l'import est marqué « écart accepté »,
  l'écart reste enregistré et affiché avec le compte, et son solde devient le nouveau point de comparaison. Raison
  (amendement du 03/12/2026) : une banque peut inscrire après coup une opération datée d'un jour déjà exporté ; sans
  cette sortie, le compte resterait bloqué pour toujours. L'écart n'est jamais accepté en silence. Cause la plus probable : un export qui ne recouvre pas le précédent (il manque des jours
  entre les deux), d'où la consigne d'exporter avec recouvrement.
  **Amendement du 04/12/2026 (revue finale, I-6)** : une opération inscrite après l'export, mais datée d'un jour déjà
  exporté (jusqu'au jour A du solde de référence), n'est pas dans le solde A. Le contrôle ajoute donc à l'attendu les
  opérations **ajoutées par l'import en cours** dont le jour est dans la période du relevé de référence (de son premier
  jour à A compris) : un ajout tardif ne fait plus d'écart, un vrai trou en fait toujours un.
- Boursorama ne fournit qu'un solde « disponible », qui peut différer du solde comptable (opérations de carte en
  attente). **[Builder, à mesurer sur deux exports réels successifs]** : si l'écart n'est pas nul et stable, le
  contrôle est désactivé pour cette banque et le compte rendu l'indique ; il n'est jamais « ajusté » pour passer.
- Le solde affiché en haut de l'écran Comptes est ce solde de fin, avec sa date.

### 8.3 Dédoublonnage
Deux exports qui se chevauchent, plus tard deux formats différents pour la même période (un OFX puis un PDF), ou un
fichier et la synchro, ne doivent pas doubler une opération. Empreinte **[Choix du concepteur]** : compte + date +
montant + rang parmi les opérations du même compte, du même jour et du même montant. **Le libellé n'en fait pas partie** :
il diffère d'un format à l'autre pour une même opération. Deux paiements identiques le même jour restent deux
opérations grâce au rang, à condition que chaque fichier couvre des journées entières, ce qui est le cas d'un relevé.
Upsert sur l'empreinte ; le premier libellé reçu est conservé. L'identifiant bancaire (`FITID`) est enregistré pour la
synchro future, mais **ne sert pas à l'identité** : selon la banque c'est un numéro, un identifiant aléatoire ou une
chaîne fabriquée à partir du libellé, et rien ne garantit qu'il reste le même d'un export à l'autre. Les échantillons
confirment le besoin du rang (jusqu'à 8 opérations de même montant le même jour sur un compte). La date retenue est la
date d'opération comptable (`DTPOSTED`), ramenée au jour en `Europe/Paris`.

## 9. Classement

### 9.1 Règles, sans IA dans cette livraison **[Choix du concepteur]**
Le classeur n'ayant pas de libellés bancaires, **il n'existe aucune règle au départ** pour les relevés à partir de 2024.
Au premier import, toutes ces opérations arrivent donc en « À classer ». Pour que ce travail, fait une seule fois, reste
court, l'écran « À classer » **regroupe les opérations par libellé normalisé** (chiffres variables et dates retirés) et
trie les groupes par nombre d'opérations : « 36 opérations, de 2024 à 2026 » se classent d'un geste, catégorie et bien,
ce qui crée la règle. Les prélèvements et virements récurrents forment peu de groupes pour beaucoup d'opérations ; les
paiements isolés restent à classer un par un ou à laisser dans une catégorie générale.

Ensuite, pour chaque nouvelle opération : la règle la plus précise qui correspond s'applique (catégorie et, s'il y a
lieu, bien). Aucune règle, ou deux règles de même précision qui se contredisent : `a_classer`. Les opérations déjà
classées `sur` ne sont jamais modifiées par une nouvelle règle. L'IA locale pour proposer une catégorie (§7.3 de la
spec) viendra en 2b, une fois mesuré ce que les règles laissent de côté.

**Correspondance par égalité et ordre des règles (amendement du 04/12/2026, revue finale du 2a)** : une règle
correspond quand le libellé normalisé de l'opération est **égal** à son motif, et non plus quand il le **contient**.
Raison : le groupe affiché est défini par l'égalité ; une règle « contient » posée sur un libellé court (« EAU »,
« VIR SEPA ») classait en silence des opérations sans rapport, jusqu'à faire sortir un loyer des totaux comme
« Transfert interne ». Classer un groupe classe donc exactement le groupe affiché. Le classement par longueur de motif
disparaît. Pour un même libellé, l'ordre est explicite et total : règle au **montant exact** (mensualité d'un crédit),
puis règle d'un **compte** (virement confirmé), puis règle **générale** ; deux règles de même rang qui se contredisent
laissent l'opération `a_classer`. Une règle a une identité unique (motif, compte, sens, fourchette) et un motif jamais
vide : les opérations sans libellé (faites de chiffres) forment un groupe « Sans libellé » par sens, classé sans règle.
« Faire pareil pour les opérations semblables » corrige la règle qui gagne pour l'opération corrigée (ou en crée une,
au montant exact si un crédit est choisi). Une règle « contient » reste possible plus tard, dans un éditeur de règles,
avec une longueur minimale et des frontières de mots.

### 9.1 bis Classement automatique par l'IA locale (amendement du 09/12/2026) **[Décidé par Jeff]**
Demandé par Jeff pendant la recette du 2a, après l'abandon du classeur : sans règle de départ, le premier classement de
plusieurs milliers d'opérations à la main est trop long. L'IA locale, prévue en 2b, est donc avancée.

- **Quoi** : toutes les 5 minutes, le worker demande à Ollama de classer les **groupes** restés « à classer » (même
  libellé normalisé, même sens), par lots de 15. Sa décision devient une règle générale d'origine `ia`, appliquée aux
  opérations du groupe, qui sont marquées « classée par l'IA ». Les relevés suivants réutilisent la règle sans rappeler
  l'IA.
- **Tout est classé, le doute est signalé [Décidé]** : l'IA classe aussi ce dont elle n'est pas sûre (certitude haute,
  moyenne ou basse) ; ces opérations comptent tout de suite dans les totaux. L'écran « Classé par l'IA » les liste, les
  moins sûres d'abord, jusqu'à ce qu'un utilisateur valide ou corrige chaque groupe ; un bouton valide d'un geste tous
  les groupes sûrs.
- **Garde-fous [Choix du concepteur]** : l'IA choisit une catégorie dans la liste de la base (une liste type est créée
  par la migration ; « Transfert interne » ne lui est jamais proposé) et n'en invente pas ; elle n'affecte un bien que si
  le libellé le désigne, sinon aucun (un bien « non réparti » sert de pot commun aux revenus et charges de location sans
  bien précis) ; elle ne reçoit que des libellés et un sens, jamais un montant, et n'en produit aucun ; une règle
  existante n'est jamais écrasée ; un groupe touché par un virement proposé (9.2) est laissé à l'utilisateur ; réponse
  inutilisable : catégorie « Divers », certitude basse, comptée à part (« sans réponse lisible ») dans le journal et
  l'audit. Un essai à blanc (`jg:classement-ia-essai`, aucune écriture) mesure l'effet d'une consigne, d'un modèle
  ou de la réflexion du modèle avant de reclasser. Essais du 11/12/2026 avec `qwen3.5:9b` : ni une consigne
  détaillant la forme des libellés, ni la réflexion (33 s par groupe au lieu de 1 s) n'ont donné de gain mesurable ;
  la consigne d'origine est gardée et la tâche tourne sans réflexion. Les gros groupes de virements se classent à la
  main, une fois, dans l'écran de relecture.
- **Exemples du foyer** (amendement du 11/12/2026) : la consigne cite, pour chaque catégorie, jusqu'à 8 libellés que
  le foyer y a rangés (sous-catégories du classeur, motifs des règles humaines ; jamais les règles de l'IA ni les
  transferts internes), et chaque ligne à classer est suivie d'au plus 3 décisions du foyer partageant avec elle un
  mot significatif (mots de type d'opération et formes juridiques exclus, mot présent dans plus de 25 exemples
  ignoré). C'est une indication pour l'IA, jamais une règle : l'égalité du libellé reste la seule correspondance
  automatique (§9.1). Ces exemples sont **réservés à l'IA locale** (reprise du 25/12/2026) : ils contiennent des
  libellés saisis à la main et des motifs de virements, hors du périmètre que la décision du 13/12/2026 autorise à
  sortir. `consigneIa` ne les cite que sur demande explicite (`exemplesFoyer: true`), ce que seul l'appel à Ollama
  fait ; un test vérifie que rien de tel ne figure dans ce que Claude reçoit.
- **L'humain a toujours la main** : classer, corriger ou valider un libellé transforme la règle de l'IA en règle
  ordinaire et corrige toutes les opérations qu'elle avait classées.
- **Ollama éteint** (jour rouge, NAS arrêté) : rien n'est classé, les opérations attendent dans « À classer ».
- **Approches écartées** : proposer sans classer (ne vide pas la liste, c'est le travail que Jeff veut éviter) ; classer
  opération par opération (des milliers d'appels, et des opérations de même libellé classées différemment) ; une IA
  dans le cloud pour **tous** les libellés (les virements et les chèques portent des noms de personnes : ils ne
  sortent pas du réseau local).
- **Amendement du 13/12/2026 [Décidé par Jeff]** : la règle « des libellés bancaires ne sortent pas du réseau local »
  est levée pour les **paiements par carte et les prélèvements** seulement, qui peuvent être classés par Claude
  (liste blanche sur le début du libellé, libellé normalisé sans chiffres, jamais un montant ; éteint par défaut,
  `JG_CLASSEMENT_CLAUDE=1` ; même plafond mensuel que l'assistant ; tout lot que Claude ne classe pas repart chez
  Ollama). Conception : `2026-12-13-joliment-gere-classement-claude-design.md`.

### 9.2 Virements internes
Une opération de nature transfert interne n'entre ni dans les entrées ni dans les sorties, quelle que soit la vue.
Détection des nouveaux virements **[Choix du concepteur]** : deux opérations de montants opposés, sur deux comptes du
foyer, à trois jours d'écart au plus, sont proposées comme transfert interne dans « À classer » ; l'utilisateur confirme,
et la règle se crée comme en 9.1. Pas de neutralisation automatique sans confirmation.

## 10. Interface

Maquette cliquable vue par Jeff le 03/12/2026 : `docs/superpowers/maquettes/2026-12-03-comptes.html` (données inventées).
Elle montre aussi des éléments de la livraison 2b (« Reste du mois », « À venir », « À regarder ») : en 2a ils sont
absents. Nouvelle entrée « Comptes » dans le menu.

- **Sélecteur de mois** et **sélecteur de vue** : Tout le foyer / La maison / Le locatif, plus un **filtre par bien**
  dans la vue locatif.
- **Chiffres du haut en 2a** : résultat du mois (entrées moins sorties), entrées, sorties. Le « solde des comptes »
  n'est affiché que s'il est connu par un relevé, avec sa date (« au 30/11 »), et seulement dans la vue foyer : les
  comptes sont communs aux deux vues, un « solde du locatif » n'existe pas. **Amendement du 04/12/2026 (revue finale,
  mineur 2)** : la date s'écrit toujours avec l'année (« au 30/11/2026 ») et, quand les derniers soldes des comptes
  ne sont pas du même jour, la carte le dit : « entre le JJ/MM/AAAA et le JJ/MM/AAAA » (le plus ancien et le plus
  récent). « Reste du mois » et « À venir » : 2b.
- **Entrées et sorties par catégorie** (la maquette dit « par origine » pour les entrées : ce sont les catégories de
  nature revenu), cliquables jusqu'à la liste des opérations ; une opération se
  reclasse en un geste (catégorie et bien).
- **Crédits** : dans les sorties, la ligne des crédits affiche son découpage (capital, intérêts, assurance) dès que
  l'échéancier du mois est connu et le crédit validé ; sinon le montant seul, sans découpage inventé. **Amendement
  du 04/12/2026 (revue finale, mineur 3)** : le découpage n'apparaît que sur une ligne de **sorties**, et seulement si
  capital + intérêts + assurance de l'échéance du mois égale exactement le total des opérations rattachées à ce crédit,
  sur la ligne comme dans tout le mois ; sinon (mensualité qui a changé, prélèvement partagé entre deux catégories,
  opération de plus) aucun découpage.
- **Année par année** : pour la vue choisie, un tableau catégories × années et un tableau mois × années (entrées,
  sorties, résultat), avec l'écart par rapport à l'année précédente. Les années incomplètes sont marquées comme telles.
- **À classer** : compteur et liste, accessibles depuis l'écran. **Amendement du 04/12/2026 (revue finale,
  mineur 1)** : le compteur « À classer (N) » donne le nombre de **toute** la base (tous mois, toutes vues), comme la
  liste qu'il ouvre ; la ligne « À classer » des listes reste celle du mois et de la vue.
- **Crédits** (page) : la liste des fiches, leur état (`à valider` / `validée`), le capital restant dû.

Simplicité et absence de jargon comme partout (Morgane) ; PC et téléphone ; chaque chiffre affiché vient du SQL.

## 11. Crédits

- **Création des fiches [Choix du concepteur, à confirmer par Jeff]** : **saisie guidée, sans extraction automatique**.
  Pour chaque crédit, un formulaire court (bien, banque, capital, taux, durée, date de début, différé, assurance,
  mensualité, capital restant dû à une date) rempli par Jeff avec le document de la banque ouvert à côté (lien vers le
  document déjà collecté). Les captures d'écran du 03/12/2026 montrent que l'espace client de chaque banque affiche
  justement ces champs : une fiche se remplit en recopiant un écran. Une dizaine de fiches (immobilier et
  consommation ; un crédit à la consommation n'est rattaché à aucun bien), une seule fois. Raison : construire une lecture automatique fiable des offres de prêt coûterait bien plus que
  huit saisies, et une erreur de lecture sur un taux fausserait tout. La lecture automatique pourra venir plus tard.
  La fiche reste `a_valider` jusqu'à sa validation ; aucun chiffre d'une fiche non validée n'entre dans un total.
- **Tableaux d'amortissement PDF** : quatre existent (trois mises en page). Ils ne sont **pas lus automatiquement en
  2a** : trois lecteurs pour quatre documents, alors que l'échéancier se calcule. Ils restent attachés à la fiche comme
  document source et servent de points de repère. Leur lecture pourra être ajoutée si le calcul s'écarte trop (prêts à
  phases : préfinancement, différé total), ce que l'écart affiché ci-dessous révélera.
- **Échéancier** : toujours **calculé par le code** à partir de la fiche validée (origine `calcul`) : phase de différé
  éventuelle (partiel : intérêts seuls ; total : intérêts ajoutés au capital), puis mensualités constantes. Le tableau
  de la banque n'est pas ressaisi : Jeff saisit sur la fiche un point de repère lu sur l'écran de la banque (capital
  restant dû à une date), et l'écart avec l'échéancier calculé est affiché, jamais tranché en silence.
- **Lien avec les opérations** : une règle (9.1) rattache la mensualité prélevée à son crédit ; le découpage affiché
  vient de l'échéance du même mois.
- **Capital remboursé** : affiché à part des intérêts et de l'assurance. La vue « patrimoine » de la spec (§7.4) reste
  au Bloc 3.

## 12. Ce que ce bloc prépare pour la suite

- **2b** : synchro Enable Banking (lecture seule, mode restreint gratuit). Points à lever avant de concevoir : prise en
  charge de Boursorama, durée des consentements par banque, adresse de retour après validation alors que l'appli n'est
  joignable que par Tailscale, liaison des comptes personnels. Prélèvements à venir déduits des récurrences de
  l'historique. Bloc « À regarder ». Analyse des crédits : coût restant de l'assurance par prêt, seuil de rentabilité
  d'un rachat ; les règles légales citées en séance (changement d'assurance, plafond des pénalités) sont à revérifier.
- **Bloc 6, analyse financière et fiscale [Demandé par Jeff le 03/12/2026]** : l'IA proposera des pistes à partir des
  chiffres calculés par le code, à valider avec le comptable. Données qui manqueront et qu'il faudra recueillir dans un
  **profil fiscal** : régime de chaque bien (nu, meublé, saisonnier ; micro ou réel), mode de détention (nom propre,
  indivision, SCI), parts et tranche d'imposition, déficits et amortissements en cours, revenus complets du foyer.
  **Ce bloc y contribue par la nature fiscale des catégories** (charge déductible des revenus locatifs, intérêt
  d'emprunt, travaux, dépense personnelle…) : renseignée dans la table de correspondance du §7 quand elle est évidente,
  vide sinon. Aucun calcul d'impôt dans ce bloc.

## 13. Sécurité et exploitation

- Aucune donnée réelle dans le dépôt : les tests utilisent des classeurs et relevés **fabriqués**. Le classeur, les
  relevés et les tables de correspondance restent hors dépôt.
- Journaux et messages d'erreur : jamais de montant, de libellé ni de numéro de compte ; des identifiants et des
  textes fixes, comme pour les mails et les documents.
- Les fichiers déposés ne sont pas conservés après import **[Choix du concepteur]** : seules leur empreinte et leurs
  opérations le sont. Le journal d'audit trace chaque import et chaque correction (auteur, date).
- Toute page et toute action passe par `exigerSession()`.

## 14. Critères d'acceptation (recette 2a)

1. Import du classeur : totaux par année et par compte égaux à ceux du classeur pour les lignes importées, au centime ;
   compte rendu des lignes écartées par motif ; relance sans doublon.
2. Aucune ligne « Prévisionnel », aucun compte professionnel, aucune donnée de l'onglet « Divers » en base.
3. Import de relevés : un même fichier déposé deux fois, ou deux fichiers qui se chevauchent, n'ajoutent aucune
   opération en double ; les quatre variantes OFX (une par banque) sont lues ; un fichier dont le solde ne raccorde
   pas avec l'import précédent n'importe rien ; un fichier déposé sur le mauvais compte est refusé.
4. Écran Comptes : les trois vues et le filtre par bien donnent des totaux égaux aux requêtes SQL de contrôle ; un
   virement interne ne change ni les entrées ni les sorties.
5. Une opération incertaine n'est jamais affichée comme classée ; une correction avec règle classe les semblables.
6. Chaque crédit a une fiche ; une fiche non validée ne contribue à aucun total ; le découpage d'une mensualité
   égale la ligne de l'échéancier.
7. Comparaison annuelle disponible de 2019 à l'année en cours ; tout mois ou toute année où un compte suivi n'est pas
   couvert est marqué incomplet, avec le nom du compte manquant.

## 15. Laissé au builder

Bibliothèques de lecture (xlsx, OFX), schéma détaillé et index, forme exacte des règles, mise en page fine des
écrans dans le respect de la maquette et du §10, découpage en tâches, jeux de données fabriqués pour les tests.
