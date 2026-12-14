# Recette du bloc 2a : comptes bancaires, historique depuis 2019 et crédits

Fonction `jg` à définir comme dans `docs/exploitation.md`. URL : `https://clawhost.<tailnet>.ts.net`. Aucune donnée
réelle dans ce fichier : ni banque, ni compte, ni montant, ni libellé. Les tableaux à remplir à la main le sont sur une
**copie hors du dépôt** (ou avec des désignations neutres : « banque à fenêtre de six mois », « compte joint »…).

Les numéros (1 à 7) renvoient aux critères d'acceptation du §14 de la spec
(`docs/superpowers/specs/2026-12-03-joliment-gere-bloc2-comptes-design.md`). Les requêtes SQL se lancent dans la base de
production, en lecture seule :

```bash
jg podman exec -i systemd-joliment-db psql -U "<POSTGRES_USER>" -d "<POSTGRES_DB>" <<'SQL'
-- requête ici
SQL
```

> Le tag git `bloc-2a` n'est posé qu'après validation de la recette manuelle par Jeff et Morgane.

## Partie automatique (poste de dev)

- [ ] **Step 1 : tout est vert**, jamais en parallèle : `pnpm verifier`, `pnpm test:e2e` (pc et telephone),
  `pnpm test:bats`. Résultats : à consigner (date, commit, nombres de tests).

## Mise en service sur clawhost

À faire par Jeff, dans l'ordre de la partie « Bloc 2a » de `docs/exploitation.md`.

- [ ] **Step 2 : déploiement** : image reconstruite, `jg systemctl --user status 'joliment-*'` montre trois unités
  actives ; l'entrée « Comptes » est dans le menu ; l'écran « Comptes » s'ouvre (« Ce qui entre et ce qui sort, mois
  par mois. »). Sauvegarde faite avant l'import (`jg systemctl --user start jg-sauvegarde.service`).

## Import du classeur

- [ ] **Step 3 : import à blanc puis réel** (partie 2 de l'exploitation).
  - [ ] **D'abord** : la commande fonctionne sur clawhost, `podman cp` du classeur vers `/tmp` du conteneur puis
    `jg podman exec systemd-joliment-app node dist/import-classeur.js /tmp/classeur.xlsx` (l'image réelle n'a pas pu
    être construite sur le poste de dev : seul un équivalent a été essayé). Un fichier du dépôt est refusé :
    `jg podman exec systemd-joliment-app node dist/import-classeur.js /app/package.json` affiche « Refusé : le
    classeur et le fichier de correspondance doivent rester hors du dépôt. » (code 2, rien d'écrit).
  - [ ] La dernière relance à blanc affiche « Aucune décision en attente : relancez avec --appliquer pour
    importer. » ; `--appliquer` affiche « Import du classeur terminé. ». Bilan obtenu : ___ nouvelles, ___ mises à
    jour, ___ supprimées, ___ conservées.
  - [ ] **Garde-fou des relevés d'avant 2024** : si des relevés ont déjà été déposés, la relance à blanc avertit
    quand des opérations de relevés sont datées d'avant 2024, et `--appliquer` refuse (« Refusé : N opérations de
    relevés bancaires sont datées d'avant 2024, sur N comptes : … », code 2, rien d'écrit). Réparer d'abord le
    rattachement (exploitation, partie 3, « Réparer un rattachement de relevé ») ; `--malgre-releves-avant-2024`
    seulement si ces comptes ne sont **pas** dans le classeur. Refus constaté : ☐ oui ☐ non (aucun relevé déposé).
  - [ ] **Référentiel corrigé à la relance** : après avoir changé la nature d'une catégorie (ou le type d'un bien,
    section `biens`) dans la correspondance, une relance `--appliquer` affiche « Référentiel : 1 catégorie dont la
    nature a été corrigée, … » et `select nom, nature from categorie order by 1;` le montre. Deux natures pour un même
    nom de catégorie sont refusées, avec le nom de la catégorie.
- [ ] **Critère 1 : totaux égaux au classeur, au centime, par année et par compte.** Requête « par année et par compte »
  de l'exploitation (partie 2.3) comparée au classeur (lignes « Passé » des comptes non exclus, jusqu'à décembre 2023) :

  | Compte (désignation neutre) | Année | Lignes appli | Entrées appli | Sorties appli | Entrées classeur | Sorties classeur | Égal ? |
  |---|---|---|---|---|---|---|---|
  | | | | | | | | |

  - [ ] Le compte rendu donne, par année, les lignes écartées par motif (« prévisionnel », « total », « sans
    montant », « compte exclu »…), et leur nombre est plausible au regard du classeur.
  - [ ] **Comparaison à l'écran** : « Comptes » → « Année par année », vue « Tout le foyer » : colonnes 2019 à 2023 des
    tableaux « Totaux par année » et « Par catégorie » égales au classeur, aux lignes classées « Transfert interne »
    près (elles ne comptent pas à l'écran, voir l'exploitation).
  - [ ] **Relance sans doublon** : relancer `--appliquer` → « Opérations : 0 nouvelles, 0 mises à jour,
    0 supprimées, 0 conservées. » ; la requête ci-dessus redonne exactement les mêmes chiffres.
- [ ] **Critère 2 : rien d'interdit en base.**
  - [ ] Aucune ligne « Prévisionnel » : aucune opération du classeur après la bascule, résultat `0` :
    `select count(*) from operation where source = 'classeur' and date_operation >= timestamptz '2024-01-01 00:00 Europe/Paris';`
    et le total des lignes importées est égal à la somme des « importées » du compte rendu.
  - [ ] Aucun compte professionnel : `select banque, libelle, titulaire, type from compte_bancaire order by 1, 2;`
    ne liste que des comptes du foyer.
  - [ ] Rien de l'onglet « Divers » : aucune catégorie, aucun compte ni libellé d'opération n'en vient
    (`select nom, nature from categorie order by 1;` relu ; l'import ne lit que l'onglet « COMPTES »).
- [ ] **Test de restauration** une fois le classeur importé : `jg systemctl --user start jg-restauration-test.service`
  finit par « Restauration OK : 2 utilisateurs, N tables » ; il vérifie désormais aussi les 8 tables du bloc 2a
  (`compte_bancaire`, `bien`, `categorie`, `import_fichier`, `operation`, `regle_categorisation`, `credit`,
  `echeance_credit`).

## Relevés bancaires

- [ ] **Step 4 : premier relevé de chaque compte** : la question « À quel compte appartient ce relevé (numéro
  finissant par XXXX) ? » apparaît ; le compte du classeur est choisi ; la ligne de compte rendu commence par
  « Compte « <le compte choisi> », relevé du JJ/MM/AAAA au JJ/MM/AAAA : » (compte et période à relire) ; elle mentionne
  « déjà dans le classeur » quand l'export commence avant 2024, et finit par « Premier relevé de ce compte : solde
  enregistré. » (ou « Solde non vérifié : cette banque ne donne que le solde disponible, qui peut différer du solde
  réel. » pour la banque dont le relevé ne donne qu'un solde disponible).
  - [ ] La question ne propose que des comptes **ouverts** sans numéro (un compte fermé du classeur n'y est pas).
  - [ ] Pour un export qui commence avant 2024, la phrase « Ce relevé contient des opérations d'avant 2024 : s'il
    s'agit d'un compte du classeur, choisissez-le ci-dessus, sinon ces mois seraient comptés deux fois. » apparaît
    avant « Nouveau compte ».
  - [ ] La période du compte rendu s'arrête au plus tard **la veille** du dépôt (« du … au <veille> ») : le jour du
    dépôt, encore ouvert, n'est pas compté comme couvert.
- [ ] **Step 5 : deux exports réels successifs par banque**, le second recouvrant le premier de quelques jours
  (partie 3 de l'exploitation). Contrôle recalculé pour chaque compte, sur ses deux derniers relevés (attendu : `0`
  pour les banques à solde comptable ; pour la banque à solde disponible, noter l'écart des deux passages) :

  ```sql
  with i as (
    select i.compte_id, i.type_solde, i.solde_fin_centimes as solde,
           (i.solde_fin_at at time zone 'Europe/Paris')::date as jour,
           row_number() over (partition by i.compte_id order by i.solde_fin_at desc, i.cree_at desc) as rang
    from import_fichier i
    where i.type = 'ofx' and i.controle <> 'echec' and i.solde_fin_centimes is not null
  )
  select c.libelle, b.type_solde, a.jour as jour_precedent, b.jour as jour_dernier,
         b.solde - a.solde - coalesce((
           select sum(o.montant_centimes) from operation o
           where o.compte_id = b.compte_id
             and (o.date_operation at time zone 'Europe/Paris')::date > a.jour
             and (o.date_operation at time zone 'Europe/Paris')::date <= b.jour), 0) as ecart_centimes
  from i a
  join i b on b.compte_id = a.compte_id and a.rang = 2 and b.rang = 1
  join compte_bancaire c on c.id = b.compte_id
  order by 1;
  ```

  | Banque (désignation neutre) | Type de solde | Export 1 (période) | Phrase obtenue | Export 2 (période, jours recouverts) | Phrase obtenue | « déjà connues » | Écart recalculé (centimes) |
  |---|---|---|---|---|---|---|---|
  | banque à fenêtre de six mois | | | | | | | |
  | banque à fenêtre d'environ un an | | | | | | | |
  | banque à fenêtre d'environ deux ans | | | | | | | |
  | banque dont le relevé ne donne qu'un solde disponible | disponible | | « Solde non vérifié : cette banque ne donne que le solde disponible… » | | « Solde non vérifié : cette banque ne donne que le solde disponible… » | | |

  - [ ] Banques à solde comptable : « Solde vérifié. » au second export, écart recalculé `0`.
  - [ ] Banque à solde disponible : deux écarts notés (premier passage ___, second passage ___). Dans 2a, son contrôle
    reste coupé et le compte rendu le dit ; s'ils sont nuls et stables, le contrôle pourrait être activé pour elle
    (décision à prendre avec Jeff, aucun changement dans 2a).
- [ ] **Critère 3 : aucun doublon, quatre variantes lues, solde qui ne raccorde pas refusé, mauvais compte refusé.**
  - [ ] Le même fichier déposé une seconde fois : « 0 opération ajoutée, N déjà connues, … 0 à classer. » suivi de la
    phrase de contrôle du premier dépôt ; le nombre d'opérations du compte ne change pas.
  - [ ] Les deux exports qui se recouvrent du Step 5 : les jours recouverts sont comptés « déjà connues », et le
    nombre d'opérations du compte en base augmente seulement des opérations nouvelles.
  - [ ] Les quatre banques (quatre variantes OFX) ont été lues sans refus.
  - [ ] Un fichier qui ne raccorde pas n'importe rien : couvert par les tests d'intégration (« Review Focus 1 : trou
    entre deux exports → écart, rien d'importé, échec enregistré ; un export corrigé passe ») ; en réel, si le message
    « Le solde ne raccorde pas avec le relevé précédent. … » apparaît, « Annuler » donne « Relevé non importé. » et le
    nombre d'opérations du compte ne change pas.
  - [ ] Mauvais compte : une fois un compte rattaché, ses relevés sont reconnus par leur numéro et la question du
    compte ne réapparaît plus (aucun moyen de les déposer ailleurs) ; le refus « Ce fichier vient d'un autre compte. »
    est couvert par le test d'intégration « fichier d'un autre compte déposé avec compteId → refusé, rien d'écrit ».
  - [ ] À la **première** question, choisir un compte qui a déjà reçu les relevés d'un autre numéro est refusé :
    « Ce compte est déjà associé à un autre numéro. », rien n'est importé (couvert aussi par le même test
    d'intégration). Attention : un compte **sans** numéro choisi par erreur est, lui, accepté (voir l'exploitation,
    partie 3) : vérifier chaque réponse avant « Importer », puis relire le nom du compte en tête de la ligne de compte
    rendu.

## Classement

- [ ] **Step 6 : premier classement chronométré** (écran « À classer ») : nombre de groupes au départ ___, opérations à
  classer au départ ___ ; durée pour classer les groupes les plus nombreux ___ min ; opérations restant à classer ___.
  Les « Virements entre vos comptes ? » confirmés par « Oui » disparaissent des entrées et sorties.
- [ ] **Critère 5 : rien d'incertain affiché comme classé ; une correction avec règle classe les semblables.**
  - [ ] Écran « Comptes » : toute opération non classée est sous la ligne « À classer », jamais sous une catégorie.
  - [ ] Ouvrir une ligne, corriger une opération en cochant « Faire pareil pour les opérations semblables »,
    « Enregistrer » : les opérations semblables encore à classer suivent ; une opération déjà classée n'a pas bougé.
- [ ] **Règles par égalité du libellé** (amendement du 04/12/2026 au §9.1) : classer un groupe ne classe que ce
  groupe ; un libellé plus long qui le contient (par exemple le même commerçant suivi d'une ville) reste « à classer »
  dans son propre groupe. Liste des règles à relire :
  `select motif, compte_id is not null as par_compte, sens, montant_min_centimes is not null as montant_exact from regle_categorisation order by 1;`
  (une seule ligne par motif, compte, sens et montant).
- [ ] **Virement confirmé** : la case s'intitule « Faire pareil à l'avenir pour ces deux libellés », et le texte
  dessous nomme les deux comptes et dit que seuls ces mêmes libellés seront classés.
- [ ] **Groupe « Sans libellé »** (s'il y en a) : « Classer » classe ses opérations, sans poser de règle.
- [ ] **« À classer (N) »** sur l'écran « Comptes » : N est le même quel que soit le mois ou la vue affichés, et égal
  au total des groupes de l'écran « À classer » : `select count(*) from operation where etat = 'a_classer' and montant_centimes <> 0;`.

### Classement automatique par l'IA locale (amendement du 09/12/2026, conception §9.1 bis)

Le critère 5 se lit désormais ainsi : rien d'incertain n'est affiché comme **validé** ; ce que l'IA a classé compte dans
les totaux mais reste listé dans « Classé par l'IA » tant qu'il n'est pas relu.

- [ ] **Après le dépôt des relevés**, attendre 5 à 10 minutes (NAS et Ollama allumés) : la liste « À classer » se vide,
  sauf les virements entre comptes proposés et les groupes « Sans libellé ». Groupes restants ___.
- [ ] **Écran « Comptes »** : le lien « Classé par l'IA, à relire (N) » apparaît ; N égale
  `select count(*) from operation where classee_par_ia;`.
- [ ] **Écran « Classé par l'IA »** : les groupes « Peu sûr » sont en tête ; chaque groupe montre une catégorie de la
  liste (aucune catégorie inventée : `select count(*) from categorie;` n'a pas bougé pendant le passage de l'IA).
  - [ ] « Valider » sur un groupe juste : il quitte la liste, ses opérations gardent leur catégorie.
  - [ ] Changer la catégorie d'un groupe faux, « Corriger » : il quitte la liste, toutes ses opérations ont suivi
    (vérifier la ligne de la nouvelle catégorie dans l'écran « Comptes »).
  - [ ] « Valider les N groupes sûrs » : tous les groupes « Sûr » quittent la liste d'un geste.
- [ ] **Qualité mesurée** (sur les données réelles, hors du dépôt) : groupes classés par l'IA ___ ; corrigés à la
  relecture ___ ; dont marqués « Sûr » et pourtant faux ___ (attendu : très peu ; sinon, le dire avant de valider).
- [ ] **Un bien n'est jamais deviné** : parmi les groupes relus, aucun bien affecté sans que le libellé le nomme ; les
  versements de plateforme de location sont sur « Locations (non réparti) ».
- [ ] **Ollama éteint** : arrêter Ollama (ou attendre un jour rouge), déposer un relevé : rien n'est classé, l'accueil
  signale l'assistant local ; au retour d'Ollama, le classement reprend seul.
- [ ] **Relevé suivant** : une opération dont le libellé a déjà été classé par l'IA arrive classée sans nouvel appel
  (elle rejoint « à relire » si le groupe n'a pas encore été relu, sinon elle est classée sans marque).

### Cartes et prélèvements classés par Claude (décision du 13/12/2026, facultatif)

À dérouler seulement si Jeff active `JG_CLASSEMENT_CLAUDE` (`docs/exploitation.md`, partie « 4 bis »).

- [ ] **Avant d'activer**, essai à blanc `--claude --limite 60` : groupes rejoués ___ ; en « Achats divers » ou
  « Divers » avant ___, après ___ ; dépense de l'essai ___ $. Décision : activer / ne pas activer.
- [ ] **Après activation**, déposer un relevé : la ligne du journal du worker annonce « N groupe(s) classé(s) par
  Claude sur M envoyé(s) » ; l'écran « Réglages » montre la dépense du mois.
- [ ] **Rien d'autre ne sort** : dans l'audit `comptes.classement_ia`, `envoyesClaude` ne dépasse jamais le nombre de
  groupes de cartes et de prélèvements du passage (les virements et les chèques sont classés par Ollama).
- [ ] **Qualité mesurée** à la relecture : groupes classés par Claude ___ ; corrigés ___.
- [ ] **Claude coupé** (retirer la clé ou couper l'accès à internet) : le relevé suivant est quand même classé, par
  Ollama.

## Écran Comptes et Année par année

- [ ] **Critère 4 : les trois vues et le filtre par bien égaux au SQL ; un virement interne ne change rien.** Pour
  deux mois au moins (un mois du classeur, un mois de relevés), comparer les tuiles « Entrées » et « Sorties » des vues
  « Tout le foyer », « La maison », « Le locatif » (et chaque bien du filtre) avec la requête ci-dessous (bornes du mois
  à changer ; montants en centimes) :

  ```sql
  with o as (
    select o.montant_centimes as m, o.etat, o.bien_id, cat.nature, b.type as type_bien, b.nom as bien
    from operation o
    left join categorie cat on cat.id = o.categorie_id
    left join bien b on b.id = o.bien_id
    where o.date_operation >= timestamptz '2024-01-01 00:00 Europe/Paris'
      and o.date_operation <  timestamptz '2024-02-01 00:00 Europe/Paris'
      and o.montant_centimes <> 0
      and (o.etat <> 'sur' or cat.nature is distinct from 'transfert_interne')
  )
  select 'foyer' as vue, coalesce(sum(m) filter (where m > 0), 0) as entrees_centimes,
         coalesce(-sum(m) filter (where m < 0), 0) as sorties_centimes from o
  union all
  select 'maison', coalesce(sum(m) filter (where m > 0), 0), coalesce(-sum(m) filter (where m < 0), 0) from o
  where type_bien = 'residence_principale'
     or (bien_id is null and etat = 'sur' and nature in ('vie_courante', 'confort', 'revenu'))
  union all
  select 'locatif', coalesce(sum(m) filter (where m > 0), 0), coalesce(-sum(m) filter (where m < 0), 0) from o
  where type_bien = 'locatif'
  union all
  (select 'locatif : ' || bien, coalesce(sum(m) filter (where m > 0), 0), coalesce(-sum(m) filter (where m < 0), 0) from o
   where type_bien = 'locatif' group by bien order by bien);
  ```

  - [ ] Les six chiffres (trois vues × entrées, sorties) et ceux de chaque bien sont égaux à l'écran.
  - [ ] En vue « Tout le foyer », la ligne « Non réparti » regroupe les charges, travaux et achats sans bien.
  - [ ] Un virement confirmé (« Oui ») dont les deux opérations sont dans le même mois : les « Entrées » et les
    « Sorties » de ce mois baissent chacune de son montant, le « Résultat du mois » ne change pas, et la paire
    n'apparaît plus dans aucune ligne.
- [ ] **Solde des comptes** (mois en cours, vue « Tout le foyer » seulement) : la carte « Solde des comptes au
  JJ/MM/AAAA » (ou « Solde des comptes entre le JJ/MM/AAAA et le JJ/MM/AAAA » quand les derniers soldes des comptes ne
  sont pas du même jour : dates à comparer à la colonne `solde_fin_at` des derniers relevés) apparaît, y compris pour la banque dont le relevé ne donne qu'un solde disponible ; son montant est égal à la somme,
  sur les comptes ouverts, du solde de fin du dernier relevé de chaque compte qui en donne un :

  ```sql
  select c.libelle, d.solde_fin_centimes, d.type_solde
  from compte_bancaire c
  join lateral (
    select * from import_fichier i
    where i.compte_id = c.id and i.controle <> 'echec' and i.solde_fin_centimes is not null
    order by coalesce(i.solde_fin_at, i.fin_at) desc, i.cree_at desc
    limit 1
  ) d on true
  where c.clos_at is null or c.clos_at > now()
  order by 1;
  ```

  Un compte ouvert sans solde connu (aucun relevé, ou des relevés sans solde) est nommé sous la carte (« Sans
  <comptes> : pas de solde connu. ») et n'est pas compté.
- [ ] **Écart accepté** : pour un compte ouvert dont le dernier relevé contrôlé a été importé par « Importer quand
  même », l'écran « Comptes » (vue « Tout le foyer », quel que soit le mois) affiche « <compte> : écart de solde
  accepté le JJ/MM/AAAA (<écart signé>). » ; la ligne ne disparaît qu'après un relevé suivant de ce compte qui passe
  son contrôle (« Solde vérifié. »). S'il n'y en a pas eu en réel : couvert par le test d'intégration « écarts de
  solde acceptés » et le test e2e « écart de solde ».
- [ ] **Critère 7 : comparaison de 2019 à l'année en cours ; trous marqués avec le nom du compte.** Écran « Année par
  année » : une colonne par année de 2019 à l'année en cours (marquée « en cours ») ; chaque année trouée porte
  « incomplet » et la ligne « AAAA incomplet : il manque … » nomme les comptes ; l'« Écart avec l'année d'avant » vaut
  « — » dès qu'une des deux années est incomplète.
- [ ] **Step 7 : mois incomplets attendus constatés à l'écran.** Règle (spec §7, « Règle du mois incomplet »)
  appliquée compte par compte, puis vérifiée mois par mois sur l'écran « Comptes » (bandeau « Mois incomplet : il
  manque <comptes>. ») :
  - de 2019 à décembre 2023 : **aucun** mois incomplet pour un compte venu du classeur (il est couvert de son premier
    mois dans le classeur à décembre 2023) ; un compte créé par « Nouveau compte » n'est suivi qu'à partir de sa
    première opération ;
  - à partir de janvier 2024, pour un compte du classeur : **incomplet de janvier 2024 jusqu'au mois du premier jour
    de son premier export, ce mois compris** (sauf si l'export commence le 1er du mois). La banque dont l'export remonte
    avant 2024 n'a aucun trou ; les trois autres en ont un ;
  - un compte du classeur encore ouvert (sans `closLe`) et jamais exporté : **tous les mois depuis janvier 2024** ;
  - un jour manquant entre deux exports (export sans recouvrement) : le ou les mois de ce trou ;
  - le mois précédent est incomplet si le dernier export d'un compte s'arrête avant son dernier jour ; le mois en
    cours affiche « Mois en cours : chiffres provisoires. » à la place.

  | Compte (désignation neutre) | Premier jour du premier export | Mois incomplets attendus | Constatés à l'écran | Conforme ? |
  |---|---|---|---|---|
  | | | | | |

## Crédits

- [ ] **Critère 6 : une fiche par crédit ; fiche non validée hors des totaux ; découpage égal à l'échéancier.**
  - [ ] Écran « Crédits » : une fiche par crédit en cours (immobiliers et consommation), chacune « validée ».
  - [ ] Fiche « à valider » (avant validation, ou après « Modifier ») : son prélèvement rattaché s'affiche sur l'écran
    « Comptes » **sans** ligne « dont capital … · intérêts … · assurance … » ; après « Valider la fiche », la ligne
    apparaît.
  - [ ] Pour un mois et un crédit seul sur sa ligne de catégorie, « dont capital … · intérêts … · assurance … » est
    égal à la ligne du même mois dans l'« Échéancier » de la fiche (colonnes « Capital », « Intérêts », « Assurance »).
  - [ ] Un mois où le prélèvement du crédit ne fait pas le total de l'échéance (mensualité qui a changé, assurance
    classée dans une autre catégorie, prélèvement en plus) : aucun « dont capital … » (jamais de découpage faux) ; et
    jamais de découpage sur une ligne d'entrées.
  - [ ] La mensualité compte en entier dans les « Sorties » : le découpage ne retire rien du total.
- [ ] **Step 8 : écart de chaque fiche au point de repère** (capital restant dû lu chez la banque), phrase lue sur la
  fiche (« L'échéancier calculé correspond au capital restant dû… » ou « … diffère de X … ») :

  | Crédit (désignation neutre) | Date du repère | Écart affiché | Commentaire (différé, préfinancement…) |
  |---|---|---|---|
  | | | | |

  - [ ] Un écart non nul est compris et commenté (un prêt à phases peut justifier une lecture des tableaux PDF plus
    tard, spec §11).
- Lien de la fiche vers le document de la banque (`credit.document_id`, spec §6) : **hors 2a** (la colonne existe,
  aucun écran ne la remplit) ; rien à vérifier.

## Téléphone

- [ ] **Step 9 : vérification sur téléphone** (Tailscale actif) : écran « Comptes » lisible (tuiles, changement de mois,
  onglets de vue), « Ajouter un relevé » accepte un fichier OFX depuis le téléphone, « À classer » permet de classer
  un groupe, « Année par année » défile horizontalement avec la première colonne visible, une fiche de crédit et son
  échéancier se lisent.

## Vérifications sur les données réelles (revue finale du 2a, §5)

Ce que seuls les vrais fichiers et le vrai classeur peuvent montrer ; chaque point se coche ici, le détail se note
hors du dépôt.

- [ ] 1. Les quatre variantes OFX réelles passent le lecteur (encodage, dates sur 8, 14 ou 18 caractères, `NAME` +
  `MEMO`).
- [ ] 2. Pour chaque banque : `DTSTART` égale le premier jour réellement fourni, et `DTEND` le jour de l'export (la
  couverture s'arrête alors à la veille du dépôt).
- [ ] 3. `DTPOSTED` ne porte ni heure ni décalage de fuseau qui changerait le jour à Paris.
- [ ] 4. Deux exports successifs de chaque banque, avec recouvrement : nombre de « déjà connues » égal au
  recouvrement ; fréquence des écarts de solde dus à une opération inscrite après coup notée.
- [ ] 5. Banque à solde « disponible » : écart nul et stable entre deux exports (spec §8.2).
- [ ] 6. Classeur : totaux par année et par compte au centime ; formes réelles des libellés « à classer » venus du
  classeur relues (libellés presque identiques qui resteraient dans des groupes séparés, maintenant que les règles
  comparent le libellé entier).
- [ ] 7. `podman cp` puis `node dist/import-classeur.js` dans l'image réellement construite (exceljs et dotenv
  présents).
- [ ] 8. Liste des comptes encore ouverts : chaque compte du classeur fermé a son `closLe` ou est exclu ; sinon tous
  ses mois depuis 2024 sont « incomplets » et le bandeau perd son sens.
- [ ] 9. Échéancier calculé contre les quatre tableaux PDF et les points de repère (prêts à différé ou à paliers).
- [ ] 10. Durée du premier classement (nombre de groupes réels) et lisibilité pour Morgane, sur téléphone.

## Points connus, reportés après la recette

Relevés par les relectures du 2a et jugés sans effet sur les chiffres. À reprendre avec la livraison 2b, sauf si la
recette en montre un plus gênant que prévu.

- La chaîne de contrôle des soldes n'est pas réévaluée quand un fichier plus ancien est déposé après un plus récent ;
  le « dernier » relevé d'un compte est pris par date de dépôt, pas par date de solde.
- Banque au solde « disponible » : une opération dont la date change d'un export à l'autre serait comptée deux fois
  sans signal. Le `FITID` est enregistré ; il pourrait servir d'alerte dans le compte rendu.
- Les comptes du classeur sont retrouvés par banque et libellé, sans contrainte d'unicité en base.
- Une opération du classeur corrigée à la main puis disparue du classeur est conservée ; la retirer demande du SQL.
- Les règles sont appliquées après la validation d'un import, hors transaction : en cas d'arrêt entre les deux, les
  opérations restent « à classer » (visible, sans danger) et la ligne d'audit manque.
- Le journal d'audit est écrit après la transaction d'un classement : s'il échoue, l'écran annonce un échec alors que
  le classement est fait.
- Énumérations en `text` sans `CHECK` ; unicité du nom de catégorie sensible à la casse.
- Lecteur OFX : entités numériques non décodées ; un solde sans date refuse tout le fichier.
- Un fichier dont la période commence le jour du dépôt affiche une période inversée dans le compte rendu.
- Chaque écriture validée de la correspondance crée sa catégorie, même si aucune ligne n'est importée pour elle.
- Choisir « Aucun » crédit avec « pour les semblables » ne retire pas le crédit des opérations semblables encore à
  classer qui en portaient un.
- Crédits : « déjà payé » compte l'échéance du mois en cours ; si le bien d'une fiche change, la règle au montant
  garde l'ancien bien.
- Le serveur ne revérifie pas qu'un compte choisi à la question « À quel compte… ? » est ouvert (seule la liste
  proposée est filtrée).

## Décision

- [ ] **Step 10 : validation** : tout ce qui précède est coché, les tableaux sont remplis (hors du dépôt), les écarts
  sont expliqués. Alors seulement, Jeff pose le tag : `git commit` de ce fichier mis à jour
  (`docs: recette du bloc 2a validée`), puis `git tag bloc-2a`.

Décision sur la lecture des relevés PDF pour combler les trous (spec §7, option 2) : ☐ à faire ☐ inutile.

Date de la recette manuelle : __ / __ / ____ ; validée par : Jeff ☐ Morgane ☐
