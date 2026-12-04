# Joliment Géré — Document de conception

> Version 1 — 28/11/2026 — rédigé avec Jeff (Claude)
> Nom : **Joliment Géré** (J·O·L·I·M·E·N·T = Jeff, Leeyah, Morgane, Noam, Tommy) — dépôt : `joliment-gere`
> Emplacement cible dans le dépôt : `docs/superpowers/specs/2026-11-28-joliment-gere-design.md`

Légende : **[Décidé]** = choisi par Jeff/Morgane · **[Proposition]** = choix de conception à valider · **[Builder]** = laissé à l'implémenteur

---

## 1. Intention et pourquoi

Le foyer JMNOLI (Jeff et Morgane) gère une maison (Brie-Comte-Robert), un parc locatif (Chessy, Louvroil F1/F2, Rugny, Beaumont-du-Gâtinais, Tonnerre ; Magny, vendu, pour l'historique ; liste corrigée par Jeff le 04/12/2026) et de nombreux comptes, crédits, contrats et fournisseurs.

Le classeur `BUDGET JMNOLI.xlsx` (14 onglets, 2019 → 2026) prouve que la méthode est bonne, mais **la saisie manuelle a décroché** : grand livre arrêté en 2023, import des réservations arrêté mi-2026. Conséquences constatées le 28/11/2026 en lisant la boîte jmnolihome :

- procédure d'expulsion à Rugny bloquée **~300 jours** faute de réponse à un courrier du commissaire de justice (05/02/2026) ;
- mandat de gestion LAMY pour Tonnerre envoyé en DocuSign le 03/03/2026, jamais signé ;
- abonnements marqués « à arrêter » toujours prélevés (Make, JotForm, Airtable, Google Cloud) ;
- rejets de prélèvement (EDF, Free, Plenitude, assurance emprunteur Multi Impact) et factures Booking impayées non traités ;
- prévisionnel 2026 contenant des lignes obsolètes (contrats résiliés).

**But :** une appli qui fait ce travail en continu — elle collecte (mails, Drive, banques), comprend (factures, fournisseurs, biens), surveille (anomalies, échéances, dossiers qui stagnent), conseille (économies chiffrées) et agit (courriers, résiliations) **avec validation humaine**.

## 2. Utilisateurs **[Décidé]**

- **Morgane et Jeff, au même niveau**, sur **PC et téléphone**. Deux comptes, mêmes droits, mêmes fonctions.
- Une seule appli web, responsive, installable sur téléphone (PWA). L'affichage s'adapte à l'écran, pas à la personne.
- Morgane gère beaucoup d'échanges (étude, agences, assureurs) : l'appli doit être **simple, sans jargon**, chaque action réalisable en un ou deux gestes.

## 3. Critère de réussite **[Décidé]**

« **Tout doit fonctionner à la perfection.** » Traduction opérationnelle :

1. **Zéro erreur silencieuse.** Toute donnée incertaine (montant, fournisseur, bien, catégorie) part dans une file « À vérifier » ; rien n'est affiché comme sûr sans l'être.
2. **Zéro envoi non voulu.** Aucun mail/courrier ne part sans relecture + double confirmation (voir §7.8).
3. **Zéro perte.** Sauvegardes quotidiennes, restauration testée.
4. **Tout est traçable.** Chaque donnée a sa source (mail, fichier Drive, banque, saisie) ; chaque action a son auteur et sa date.
5. **Chaque bloc livré est complet et testé** avant le suivant (pas de fonction « à moitié »).

## 4. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Collecter automatiquement factures et documents (mails jmnolihome, Drive jmnolihome, photos).
- Fiches fournisseurs/comptes clients avec **lien direct** vers l'espace client (et procédures de résiliation).
- Synchroniser les comptes bancaires, catégoriser, rapprocher factures ↔ opérations.
- Détailler chaque poste de dépenses, par mois, par bien, par personne ; statistiques.
- Analyse financière mensuelle automatique **et** déclenchable à la demande, avec conseils chiffrés.
- Rédiger et envoyer courriers et résiliations, adaptés au process de chaque fournisseur.
- Gérer le parc locatif (baux, loyers, impayés, vacance, dossiers contentieux).
- Fonctions complémentaires acceptées : §7.9 à §7.16.

**Non-objectifs**
- Pas de paiement initié par l'appli (elle ouvre la bonne page ; l'humain paie).
- Pas de stockage de mots de passe (coffre externe type Vaultwarden ; l'appli stocke seulement des liens et n° client).
- **Périmètre bancaire [Décidé] = comptes communs uniquement** (Boursorama, Caisse d'Épargne, Société Générale, BNP). Pas de comptes personnels de Jeff ou Morgane, pas d'Itanx, pas du compte pro de Morgane (INDY).
- Pas de comptabilité légale / déclarations fiscales (l'appli prépare des chiffres, le comptable/JD2M déclare).

**Anti-objectifs (échec même si « ça marche »)**
- Morgane doit ouvrir Paperless, un terminal ou un tableur pour s'en servir.
- Un chiffre faux présenté comme sûr (ex. un montant mal lu non signalé).
- Une IA qui « calcule » : **les chiffres viennent du code/SQL, l'IA rédige** à partir de chiffres fournis.
- Un mail parti au mauvais destinataire ou avec la mauvaise pièce jointe.
- Des données financières exposées sur Internet.

## 5. Contraintes

- **Hébergement [Décidé]** : appli + base + tâches de fond sur **clawhost** (Ubuntu 24.04, 192.168.2.5) ; documents, sauvegardes et **Ollama** (RTX 3060) sur le **NAS Unraid** (TCASTELNAS, 192.168.2.3).
- **Accès distant [Proposition]** : **Tailscale** uniquement (aucun port ouvert sur la box). HTTPS via certificat Tailscale (`tailscale serve` / `tailscale cert`) — nécessaire pour la PWA et les notifications push.
- **Jours rouges Tempo [Décidé : rien ne reste allumé]** : clawhost et le NAS sont éteints ; l'appli est **indisponible** ces jours-là. Exigences : arrêt/redémarrage propres (scripts d'arrêt ordonné), **rattrapage automatique** de toutes les tâches au redémarrage (synchro banques, mails, Drive, analyses), aucun envoi perdu ni doublé (un envoi en attente au moment de l'arrêt est re-présenté pour confirmation, jamais envoyé automatiquement), notification « l'appli sera indisponible demain (jour rouge) » la veille si l'info Tempo est disponible, et récapitulatif « pendant l'arrêt » au redémarrage.
- **Stack [Préférences Jeff]** : Next.js 15 + TypeScript, **pnpm** exclusivement, PostgreSQL (**TIMESTAMPTZ partout**), **Drizzle ORM** (jamais Prisma), **fetch natif** (pas axios), upserts `ON CONFLICT`, Podman. Code complet et commenté.
- **Données très sensibles** : santé financière, dettes, procédures, identités. Chiffrement des secrets au repos, journal d'accès, pas de logs contenant des montants/identités en clair hors base.
- **Gmail** : l'API Google en mode « test » coupe l'autorisation tous les 7 jours → **IMAP/SMTP avec mot de passe d'application** pour jmnolihome.
- **Banques** : GoCardless Bank Account Data fermé aux nouveaux comptes → **Enable Banking, mode restreint gratuit** (comptes personnels liés). Consentements à renouveler périodiquement (selon banque). Import CSV/OFX en secours.

## 6. Approches considérées **[Décidé : A]**

| | Approche | Pour | Contre |
|---|---|---|---|
| **A ✅** | Appli sur mesure + **Paperless-ngx** comme moteur documentaire en coulisses | La partie la plus fragile (mails, pièces jointes, scans, OCR, doublons, archivage) repose sur un outil éprouvé | Deux systèmes à exploiter |
| B | Tout sur mesure (y compris IMAP/OCR) | Un seul système | Réécrire et fiabiliser ce que Paperless fait déjà ; plus long, plus de bugs |
| C | Assemblage Firefly III + Paperless + couche maison | Rapide | Trois interfaces, pas de gestion locative/dossiers/courriers → contraire à « une seule appli » |

**Choix A.** **Toute l'UI/UX est construite de A à Z** : Paperless n'est jamais vu par les utilisateurs (son interface reste un outil d'admin pour Jeff). Si Paperless est remplacé un jour, seul le connecteur change.

## 7. Fonctionnalités

### 7.1 Collecte des documents
- **Mails jmnolihome** : Paperless relève les pièces jointes (règles de tri par expéditeur : factures, appels de fonds, avis d'impôt, courriers d'étude, contrats). Libellé Gmail dédié pour éviter le piège « mail déjà lu = ignoré ».
- **Lecture des mails par l'appli** (IMAP, en parallèle de Paperless) pour les mails **sans pièce jointe** porteurs d'information : « votre facture est disponible » (EDF, Free…), rejets de prélèvement, relances (Booking), confirmations de résiliation, courriers d'étude, DocuSign en attente. Ces mails deviennent des **événements** (§7.6).
- **Drive jmnolihome** : copie des dossiers concernés (MAISON BRIE, CREDITS, BIENS IMMOBILIERS…) vers Paperless **sans jamais modifier/supprimer côté Drive** **[Builder : rclone ou API Drive, cf. §9]**.
- **Photo/scan** depuis le téléphone → envoyée à Paperless.
- **Extraction** (IA locale, §8) : fournisseur, date, période, montant TTC, n° client/contrat, bien concerné, échéance. Toute extraction sous un seuil de confiance → « À vérifier ».

### 7.2 Fournisseurs et comptes clients
Fiche par fournisseur/contrat : bien(s) concerné(s), titulaire, n° client/contrat, **lien direct espace client**, lien « résilier en ligne » si existant, contacts, factures, montants mensuels/annuels, tendance, date anniversaire, préavis, mode de paiement/compte prélevé, équipements à rendre, historique des échanges. Création automatique à la première facture/mail, validation humaine.

### 7.3 Banques
- Synchro quotidienne via Enable Banking pour les **comptes communs** **[Décidé]** : Boursorama, Caisse d'Épargne, Société Générale, BNP (tous les comptes communs ouverts dans ces 4 banques, épargne commune comprise). Le détail des comptes est découvert à la liaison et confirmé une fois par Jeff/Morgane.
- Alerte avant expiration d'un consentement bancaire.
- Import CSV/OFX manuel en secours.
- **Catégorisation** : règles déterministes d'abord (libellé, IBAN, montant récurrent), IA locale ensuite, validation humaine pour les cas incertains ; les corrections créent des règles.
- **Rapprochement** facture ↔ opération (montant ± tolérance, date ± fenêtre, fournisseur) ; « facture sans paiement » et « paiement sans facture » listés.

### 7.4 Dépenses et statistiques
Chaque poste détaillé : par mois, par catégorie, par bien, par personne, par compte. Comparaison N-1, moyenne 12 mois, tendance. Vues : trésorerie et **patrimoine** (part capital des crédits = épargne). Résultat mensuel **par bien** (loyers − crédit − charges − énergie − taxes).

### 7.5 Analyse mensuelle et conseils
- Automatique en début de mois + bouton « Lancer l'analyse maintenant ».
- Chiffres calculés par le code (SQL) ; **Claude rédige** la synthèse et les conseils à partir de ces chiffres (§8).
- Conseils chiffrés et actionnables, chacun lié à une action (courrier, résiliation, tâche) : hausses tarifaires, abonnements inutilisés, doublons, contrats renégociables (assurance emprunteur – loi Lemoine, assurances après 1 an), énergie (Tempo), crédits à rembourser en priorité (taux), taux de prélèvement à la source à ajuster, biens déficitaires.

### 7.6 Liste d'actions (écran d'accueil)
Cartes priorisées (rouge/orange/jaune), chacune réglable en un ou deux gestes : valider, reporter, ignorer, ouvrir. Sources : rejets de prélèvement, factures impayées, échéances, dossiers qui stagnent, documents à signer, anomalies, conseils, consentements bancaires à renouveler, éléments « À vérifier ».

### 7.7 Courriers
Rédaction (Claude) à partir de modèles et du contexte du dossier : relances, mises en demeure, réponses aux études/agences, contestations, demandes de documents. Édition libre avant envoi. Export PDF.

### 7.8 Envoi avec double validation **[Décidé]**
1. Brouillon complet (destinataire, objet, corps, pièces jointes).
2. Relecture et modification possibles.
3. « Envoyer » → **seconde confirmation** : « Avez-vous bien relu le mail avant envoi ? » + récapitulatif (destinataire, objet, pièces jointes).
4. **[Proposition]** Envoi différé de **60 s** avec bouton « Annuler ».
5. Envoi SMTP depuis jmnolihome ; copie dans « Envoyés » ; journal dans le dossier (qui, quand, contenu exact).
**Recommandés [Décidé : électronique]** — même double validation que les mails, plus affichage du coût avant envoi :
- **Destinataire professionnel** (fournisseur, banque, assureur, agence, étude, syndic) : **lettre recommandée électronique qualifiée (LRE, eIDAS)**, ex. AR24. Pas de consentement préalable requis pour un professionnel.
- **Destinataire particulier** (ex. locataire) : la LRE exige son consentement préalable → **lettre recommandée en ligne** (imprimée et distribuée par La Poste, API disponible).
- L'appli choisit le canal selon le type de destinataire (fiche contact), conserve preuves de dépôt et accusés de réception dans le dossier.
- **[Builder]** Choix du prestataire, vérification des API et des tarifs ; mode « bac à sable » pour les tests.

### 7.9 Aide à la résiliation (adaptée au fournisseur)
Base de connaissance par fournisseur : canal (espace client, bouton « résilier en ligne », mail, courrier, recommandé), adresse, préavis, pièces, équipements à rendre, confirmation attendue. L'appli génère le nécessaire, suit l'état (demandée → confirmée → dernière facture → plus aucun prélèvement) et **alerte si un prélèvement continue après résiliation**. La base s'enrichit à chaque résiliation.

### 7.10 Biens et gestion locative
Fiche bien : statut (location courte, meublé classique, nu, vacant, sous-location), régime, crédits, contrats, taxes, documents. Baux (dates, dépôt de garantie, révision IRL, charges récupérables), loyers attendus vs reçus (rapprochement bancaire), relances d'impayé graduées, **compteur de coût de vacance**, check-list de changement de régime (contrats à transférer, outils à résilier, assurance, DPE, agence).

### 7.11 Dossiers suivis
Dossiers (ex. « Rugny – expulsion », « Tonnerre – mise en gestion LAMY », « Résiliation Free ») : chronologie (mails, documents, envois), prochaine étape, échéance, **relance automatique si aucune action depuis X jours** (paramétrable par dossier).

### 7.12 Calendrier des échéances
Fins de crédits, dates anniversaire et fenêtres de résiliation, taxes foncières, assurances, validité DPE (interdiction de louer les F au 1/1/2028), trêve hivernale, révisions de loyer.

### 7.13 Coffre de documents par bien et par personne
Actes, baux, diagnostics, DPE, contrats, avis d'impôt — recherche plein texte (Paperless) via nos écrans.

### 7.14 Prévision de trésorerie 3 mois
Par compte, à partir des récurrents connus et des échéances ; alerte « tel compte passe à découvert vers le … ».

### 7.15 Simulateurs
Vendre vs louer (par bien), remboursement anticipé / ordre de remboursement des crédits, impact d'un passage en location nue (déficit foncier) — **à titre indicatif**, mention « à valider avec un professionnel ».

### 7.16 Dossier banque en un clic
Génération à jour de la fiche « situation de trésorerie / patrimoine » demandée par les banques (cf. fichier SG du 29/07/2026), export PDF/XLSX.

### 7.17 Résumé quotidien et notifications
Notification push (PWA) + résumé du jour : uniquement ce qui demande une action. Réglable par utilisateur.

### 7.18 Assistant questions
« Combien a-t-on payé d'EDF à Louvroil en 2026 ? » → réponse calculée par requêtes sur la base, rédigée par l'IA, avec lien vers les données sources.

### 7.19 Reprise de l'historique
Import unique du classeur `BUDGET JMNOLI.xlsx` (grand livre 2019-2023, réservations 2022-2026, prévisionnel, patrimoine/crédits, contacts **sans les mots de passe**) pour démarrer avec l'historique.

## 8. IA **[Décidé : mixte]**

| Tâche | Où | Pourquoi |
|---|---|---|
| Lecture/extraction factures, relevés, classification des mails | **Ollama local** (NAS, RTX 3060) | Volume élevé, données très personnelles |
| Rédaction des courriers, analyse mensuelle, conseils, réponses assistant | **Claude (API)** | Qualité de rédaction (ex. courrier à un commissaire de justice) |

Règles : l'IA ne calcule jamais un chiffre affiché (elle reçoit les chiffres) ; sortie structurée validée (JSON schema) ; seuil de confiance → « À vérifier » ; journal des appels (sans données sensibles en clair dans les logs) ; budget mensuel API plafonné avec alerte.

## 9. Architecture (cible)

```
                    Tailscale (HTTPS)
 Téléphones / PC ─────────────────────────┐
                                          ▼
 ┌──────────────────────── clawhost (Ubuntu 24.04, Podman) ───────────────────────┐
 │  app      : Next.js 15 (UI + API)                                               │
 │  worker   : tâches de fond (synchro banques, IMAP, Drive, analyses, envois)     │
 │  postgres : base de l'appli (Drizzle, TIMESTAMPTZ)                              │
 └───────┬───────────────────────────────┬────────────────────────────────────────┘
         │ API REST                      │ HTTP
 ┌───────▼──── NAS Unraid ───────────────▼──────┐        Externes
 │ Paperless-ngx (+ Redis, Gotenberg/Tika)       │        • Gmail IMAP/SMTP (jmnolihome)
 │ Ollama (RTX 3060)                             │        • Google Drive (jmnolihome)
 │ Stockage documents + sauvegardes              │        • Enable Banking (banques)
 └───────────────────────────────────────────────┘        • Claude API
```

- **[Builder]** Files de tâches : `pg-boss` (file dans PostgreSQL, pas de Redis côté appli) ou équivalent ; tâches idempotentes, reprise après arrêt (jour rouge).
- **[Builder]** Auth : 2 comptes, sessions sécurisées, verrouillage après échecs ; optionnel 2FA/passkey.
- **[Builder]** Drive : rclone (copie unidirectionnelle) ou API Drive — attention à l'expiration à 7 jours des jetons d'une appli OAuth Google en mode « test ».
- **[Builder]** Thème : clair et sombre au choix de chaque utilisateur ; accent #4A9EFF.
- Secrets (mots de passe d'application, clés API, jetons bancaires) chiffrés au repos, jamais dans le dépôt.

## 10. Données (esquisse)

Entités principales : `utilisateur`, `personne` (Jeff, Morgane, enfants pour affectation), `compte_bancaire`, `operation`, `regle_categorisation`, `categorie`, `bien`, `bail`, `locataire`, `loyer_attendu`, `fournisseur`, `contrat`, `facture` (lien document Paperless), `document`, `evenement` (issu d'un mail), `dossier`, `etape_dossier`, `courrier`, `envoi` (journal), `resiliation`, `credit`, `echeance`, `action` (cartes), `analyse_mensuelle`, `conseil`, `journal_audit`.
Toutes les dates en `TIMESTAMPTZ`, montants en centimes (entier) + devise.

## 11. Livraison par blocs (chaque bloc complet et testé avant le suivant)

| Bloc | Contenu | Critère d'acceptation (extraits) |
|---|---|---|
| 0. Socle | Dépôt, Podman, PostgreSQL, auth 2 comptes, Tailscale HTTPS, PWA, sauvegardes, journal d'audit, mode jour rouge | Restauration de sauvegarde testée ; accès téléphone hors domicile OK |
| 1. Documents & fournisseurs | Paperless + règles mails + Drive + photo ; extraction ; fiches fournisseurs/comptes clients ; file « À vérifier » | 24 derniers mois de factures jmnolihome ingérés ; aucune facture incertaine affichée comme sûre |
| 2. Banques & historique | Enable Banking, CSV/OFX, catégorisation, rapprochement ; import du classeur | Tous les comptes du périmètre synchronisés ; rapprochement mesuré ; historique 2019-2026 consultable |
| 3. Dépenses, stats, alertes, actions | Postes détaillés, vues par bien/personne ; événements mail ; rejets de prélèvement ; écran d'actions ; résumé + push | Les cas du 28/11/2026 (Booking, EDF, Free, Multi Impact, abonnements) remontent automatiquement |
| 4. Courriers, envois, résiliations | Rédaction, double validation + délai d'annulation, SMTP, base résiliation, suivi post-résiliation | Aucun envoi possible sans double confirmation (tests) ; prélèvement post-résiliation détecté |
| 5. Biens, gestion locative, dossiers, calendrier, coffre | Baux, loyers, impayés, vacance, dossiers avec relances, échéances | Dossier Rugny reconstitué et relancé automatiquement après X jours d'inactivité |
| 6. Analyses & conseils | Analyse mensuelle auto + manuelle, conseils chiffrés liés à des actions, prévision 3 mois, simulateurs, dossier banque, assistant | Chiffres de l'analyse = chiffres SQL (tests) ; dossier banque généré |

## 12. Points tranchés le 28/11/2026

1. Banques : comptes communs Boursorama, Caisse d'Épargne, Société Générale, BNP.
2. Recommandés : électroniques (LRE pour les pros, recommandé en ligne pour les particuliers).
3. Nom de l'appli : **Joliment Géré** (dépôt `joliment-gere`).
4. Jours rouges : rien ne reste allumé → appli indisponible, rattrapage au redémarrage.

## 13. Laissé à l'implémenteur

Choix des bibliothèques (IMAP, SMTP, PDF, graphiques, file de tâches, auth), schéma détaillé, design des écrans dans le respect du §2 (simplicité, un à deux gestes par action), seuils de confiance initiaux, stratégie de tests (unitaires + intégration contre Paperless/Postgres réels + jeux de données issus des cas réels anonymisés).
