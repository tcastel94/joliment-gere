# Joliment Géré, Bloc 2a (comptes, historique depuis 2019, crédits) : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** charger l'historique du foyer (classeur 2019-2023, puis exports bancaires OFX), classer chaque opération par
catégorie et par bien, et offrir l'écran Comptes (entrées, sorties, détail, trois vues, comparaison annuelle) et une
fiche par crédit.

**Architecture :** tout vit dans l'appli Next.js et PostgreSQL existants ; pas de tâche worker dans 2a. Le code métier
est dans `src/lib/comptes`, `src/lib/classeur` et `src/lib/credits` (fonctions pures testées à l'unité, services testés
en intégration sur la base de test) ; les pages ne font qu'appeler ces services après `exigerSession()`. L'import du
classeur est un script en ligne de commande lancé une fois par Jeff ; l'import OFX est une action serveur.

**Tech Stack :** Next.js 15, TypeScript, Drizzle, PostgreSQL 16, zod, Vitest, Playwright. **Une seule dépendance
nouvelle : `exceljs`** (lecture du classeur). L'OFX est lu par un lecteur maison (aucune dépendance).

**Spec :** `docs/superpowers/specs/2026-12-03-joliment-gere-bloc2-comptes-design.md` (les § cités ci-dessous y
renvoient). Maquette : `docs/superpowers/maquettes/2026-12-03-comptes.html`. Conventions : `CLAUDE.md`.

## Global Constraints

- pnpm, Drizzle, `fetch` natif, upserts `ON CONFLICT` ; identifiants, fichiers, UI et commits **en français**.
- Dates en `timestamptz`, affichage `Europe/Paris` ; **montants en centimes entiers signés** (négatif = sortie), jamais
  de flottant ni de `numeric` ; lecture et affichage par `parserEuros` / `formaterEuros` (`src/lib/montants.ts`).
- **Aucune donnée réelle dans le dépôt ni dans les logs** : ni montant, ni libellé, ni nom, ni numéro de compte. Les
  jeux de test sont fabriqués (banques « Banque Exemple », libellés inventés, numéros `00000000001`…). Un `console.error`
  ne contient jamais un libellé, un montant, un nom de fichier ni un numéro de compte.
- `exigerSession()` dans chaque page protégée et chaque action serveur ; aucun helper non-action exporté d'un fichier
  `"use server"`.
- **L'IA n'intervient nulle part dans 2a.** Chaque chiffre affiché vient du SQL ou du code.
- Interface : composants de `src/components/jg/`, jetons de couleur existants (toute nouvelle couleur de texte passe
  par `tests/unit/contrastes.test.ts`), Tailwind 4 (`text-(--var)`), simple et sans jargon, un ou deux gestes par
  action, PC et téléphone.
- L'onglet « Divers » du classeur n'est **jamais** lu ; « Amort. », « Import », « RECAP », « Contacts » non plus.
- Bascule : `BASCULE = 2024-01-01T00:00 Europe/Paris`. Classeur jusqu'à décembre 2023 inclus, OFX à partir de là.
- `pnpm verifier` passe à la fin de chaque tâche. Intégration et e2e partagent la base de test : jamais en parallèle.
- Code complet et commenté, en-tête de rôle dans chaque fichier.

## Review Focus

1. **Deux exports qui ne se recouvrent pas** (il manque des jours entre l'ancien et le nouveau) : le solde ne raccorde
   pas ; rien n'est importé, le message donne l'écart et dit d'exporter une période qui recouvre la précédente → test
   Tâche 4.
2. **Fichier qui n'est pas un OFX** (page de connexion de la banque enregistrée en `.ofx`, fichier tronqué, PDF renommé,
   fichier vide, plus de 5 Mo) : refus avec un message clair, jamais d'erreur 500 ni d'import partiel → tests Tâches 2 et 4.
3. **Paiements identiques le même jour** (jusqu'à 8 dans les exports réels), puis ré-export où la banque en montre un de
   plus : une seule opération ajoutée, aucune perdue → test Tâche 4.
4. **Correction manuelle écrasée** : une opération classée à la main ne change jamais, ni par une nouvelle règle, ni par
   une relance de l'import du classeur → tests Tâches 5 et 8.
5. **Mois à moitié couvert** (export qui commence le 4, compte sans export pendant un an) : le mois et l'année sont
   marqués incomplets avec le nom du compte, dans l'écran et dans la comparaison annuelle → tests Tâches 9 et 12.

---

## Structure des fichiers

```
drizzle/0015… (générée) · 0016_referentiel_comptes.sql (manuelle : catégorie « Transfert interne », biens)
src/lib/db/schema/comptes.ts · credits.ts
src/lib/comptes/ofx.ts            # lecteur OFX pur (1.x SGML et 2.x XML)
src/lib/comptes/libelle.ts        # libellé normalisé
src/lib/comptes/empreinte.ts      # jour de Paris, empreinte de dédoublonnage
src/lib/comptes/import-ofx.ts     # reconnaissance du compte, bascule, dédoublonnage, contrôle des soldes
src/lib/comptes/regles.ts         # application et création des règles, reclassement
src/lib/comptes/virements.ts      # propositions de transferts internes
src/lib/comptes/totaux.ts         # chiffres de l'écran (vues, catégories, opérations)
src/lib/comptes/couverture.ts     # mois et années incomplets
src/lib/comptes/comparaison.ts    # tableaux année par année
src/lib/classeur/lecture.ts · correspondance.ts · import.ts
src/lib/credits/echeancier.ts · service.ts
scripts/import-classeur.ts        # pnpm jg:import-classeur
src/app/(app)/comptes/{page.tsx,actions.ts,ajout-releve.tsx,detail-categorie.tsx}
src/app/(app)/comptes/a-classer/page.tsx · comptes/annees/page.tsx
src/app/(app)/credits/{page.tsx,actions.ts,formulaire-credit.tsx} · credits/[id]/page.tsx
tests/fixtures/ofx/{sgml-1252,sgml-utf8,xml-202,xml-220}.ofx   # fabriqués
tests/unit/{ofx,libelle,empreinte,classeur-lecture,echeancier}.test.ts
tests/integration/{import-ofx,regles,virements,import-classeur,totaux-comptes,couverture,credits}.test.ts
tests/e2e/{comptes,credits}.spec.ts
docs/exploitation.md (partie « Bloc 2a ») · docs/recette/bloc-2a.md · CLAUDE.md
```

---

### Task 1 : Schéma et référentiel

**Files :**
- Create : `src/lib/db/schema/comptes.ts`, `src/lib/db/schema/credits.ts`, migration générée, migration manuelle
  `pnpm drizzle-kit generate --custom --name referentiel_comptes`
- Modify : `src/lib/db/schema/index.ts`
- Test : `tests/integration/conventions-base.test.ts` (existant : pas de `timestamp` sans zone, pas de `numeric`)

**Interfaces :**
- Produces (tables et colonnes, noms TypeScript ; SQL en snake_case) :
  - `compteBancaire` : `id`, `banque`, `libelle`, `titulaire` (`commun` | `jeff` | `morgane`), `type` (`courant` |
    `epargne`), `identifiantOfx` (texte, unique, nullable : `"<BANKID>:<ACCTID>"`), `suiviDepuis` (timestamptz, non nul),
    `closAt` (nullable), `creeAt`.
  - `bien` : `id`, `nom` (unique), `type` (`residence_principale` | `locatif`).
  - `categorie` : `id`, `nom` (unique), `nature` (`NATURES` = `revenu`, `charge`, `travaux`, `acquisition`,
    `vie_courante`, `confort`, `epargne`, `transfert_interne`, `regularisation`, `divers`), `natureFiscale` (nullable).
  - `importFichier` : `id`, `sha256` (unique), `type` (`ofx` | `classeur`), `compteId` (nullable), `debutAt`, `finAt`,
    `lues`, `importees`, `dejaConnues`, `ecartees` (entiers), `soldeFinCentimes` (nullable), `soldeFinAt` (nullable),
    `typeSolde` (`comptable` | `disponible`, nullable), `controle` (`ok` | `premier_import` | `non_controle` | `echec`),
    `utilisateurId` (nullable), `creeAt`.
  - `operation` : `id`, `compteId`, `dateOperation`, `precisionDate` (`jour` | `mois`), `montantCentimes`,
    `libelleOrigine`, `libelleNormalise`, `categorieId` (nullable), `bienId` (nullable), `creditId` (nullable),
    `etat` (`sur` | `a_classer`), `classeeManuellement` (booléen, défaut faux), `source` (`classeur` | `fichier`),
    `importId`, `empreinte` (texte, **unique**), `identifiantBancaire` (nullable), `creeAt`. Index sur
    (`compteId`, `dateOperation`) et sur (`etat`, `libelleNormalise`).
  - `regleCategorisation` : `id`, `motif` (libellé normalisé recherché, « contient »), `compteId`, `sens` (`entree` |
    `sortie`), `montantMinCentimes`, `montantMaxCentimes` (tous nullables), `categorieId`, `bienId` (nullable),
    `creditId` (nullable), `origine` (`classement` | `correction`), `creeAt`.
  - `credit` : `id`, `libelle`, `bienId` (nullable), `banque`, `capitalCentimes`, `tauxPcm` (entier, taux annuel en
    millièmes de pour cent : 1,35 % = `1350`), `dureeMois`, `debutAt`, `differeMois` (défaut 0), `differeType`
    (`aucun` | `partiel` | `total`), `mensualiteCentimes` (hors assurance), `assuranceCentimes` (par mois),
    `repereCrdCentimes`, `repereAt` (nullables), `etat` (`a_valider` | `valide`), `documentId` (nullable), `creeAt`.
  - `echeanceCredit` : `id`, `creditId`, `mois` (timestamptz, 1er du mois à Paris), `capitalCentimes`,
    `interetsCentimes`, `assuranceCentimes`, `restantDuCentimes`, `origine` (`calcul`) ; unique (`creditId`, `mois`).
  - Constante exportée `BASCULE: Date` dans `comptes.ts`.

- [ ] **Step 1 : Test qui échoue** : dans `conventions-base.test.ts`, `it("le référentiel des comptes est en place")` :
  `select nature from categorie where nom = 'Transfert interne'` renvoie `transfert_interne` ; `select count(*) from
  bien` renvoie 10 dont un seul `residence_principale` (`BCR`).
- [ ] **Step 2 :** `pnpm test tests/integration/conventions-base.test.ts` → FAIL (table absente).
- [ ] **Step 3 :** écrire les deux fichiers de schéma, `pnpm db:generate`, puis la migration manuelle : insertion
  `ON CONFLICT DO NOTHING` de la catégorie `Transfert interne` et des biens du §6 de la spec (`BCR` en résidence
  principale ; `Chessy`, `Magny`, `Beaumont`, `Tonnerre`, `Louvroil F1`, `Louvroil F2`, `Rugny` en locatif ; liste
  corrigée par Jeff le 04/12/2026, sans `Chessy G1` ni `Chevilly`).
- [ ] **Step 4 :** même commande → PASS, y compris les tests existants sur `timestamptz` et l'absence de `numeric`.
- [ ] **Step 5 :** commit `feat(comptes): schéma des comptes, opérations, règles et crédits`.

### Task 2 : Lecteur OFX

**Files :** Create `src/lib/comptes/ofx.ts`, `tests/fixtures/ofx/*.ofx` (quatre fichiers fabriqués), `tests/unit/ofx.test.ts`.

**Interfaces :**
- Produces :
  ```ts
  export type OperationOfx = { jour: string /* "AAAA-MM-JJ" */; montantCentimes: number; libelle: string; identifiantBancaire: string | null };
  export type ReleveOfx = {
    identifiantCompte: string;            // "<BANKID>:<ACCTID>"
    debut: string | null; fin: string | null;                    // DTSTART / DTEND, "AAAA-MM-JJ"
    solde: { centimes: number; jour: string; type: "comptable" | "disponible" } | null;  // LEDGERBAL, sinon AVAILBAL
    operations: OperationOfx[];           // dans l'ordre du fichier
  };
  export class ErreurOfx extends Error {}   // message destiné à l'utilisateur, sans donnée du fichier
  export function lireOfx(octets: Buffer): ReleveOfx;
  export function centimesDepuisDecimal(texte: string): number;  // "-12.5" → -1250, "+1234,56" → 123456, sans flottant
  ```
- Fixtures (une par variante relevée au §5 de la spec, 6 opérations chacune, dont deux identiques le même jour) :
  `sgml-1252.ofx` (en-tête `OFXHEADER:100`, pas de balises fermantes, octet `0xE9` dans un libellé, date sur 14
  caractères, `NAME` + `MEMO`), `sgml-utf8.ofx` (montants avec `+`, `CHECKNUM`, `LEDGERBAL` seul), `xml-202.ofx` (date
  `AAAAMMJJHHMMSS.mmm`, une opération sans `NAME`), `xml-220.ofx` (`ACCTTYPE` `CHECKINGS`, `BANKID` hexadécimal, `DTUSER`,
  pas de `MEMO`, `AVAILBAL` seul, tout sur une ligne).

- [ ] **Step 1 : Tests qui échouent** (`tests/unit/ofx.test.ts`) :
  - pour chacune des 4 fixtures : `operations.length === 6`, somme des montants attendue, `identifiantCompte` attendu,
    `solde.type` attendu (`disponible` pour `xml-220`), premier `jour` attendu ;
  - `sgml-1252` : le libellé contient `é` (décodage Windows-1252 quand l'UTF-8 est invalide) ;
  - libellé = `NAME` et `MEMO` joints par une espace, espaces multiples réduits ; `MEMO` seul si `NAME` absent ;
  - le jour est les 8 premiers caractères de `DTPOSTED`, sans conversion de fuseau ;
  - `centimesDepuisDecimal` : `"-12.5"` → `-1250`, `"+0.07"` → `7`, `"1234,56"` → `123456`, `"12.345"` → lève ;
  - lèvent `ErreurOfx` : tampon vide, `<html>…`, `%PDF-1.4`, OFX sans `STMTTRN` **et** sans solde, OFX avec deux
    `STMTRS`, opération sans `TRNAMT` ou sans `DTPOSTED`, bloc `CCSTMTRS` / `INVSTMTRS` seul.
- [ ] **Step 2 :** `pnpm test tests/unit/ofx.test.ts` → FAIL.
- [ ] **Step 3 :** implémenter. Approche : décoder (UTF-8 strict, repli Windows-1252), puis extraire par expressions
  régulières `<BALISE>valeur` jusqu'au prochain `<` ou fin de ligne ; cela lit les deux variantes sans analyseur XML.
  Décoder les entités `&amp; &lt; &gt; &apos; &quot;`.
- [ ] **Step 4 :** PASS. **Step 5 :** commit `feat(comptes): lecteur OFX (variantes 1.x et 2.x)`.

### Task 3 : Libellé normalisé et empreinte

**Files :** Create `src/lib/comptes/libelle.ts`, `src/lib/comptes/empreinte.ts`, `tests/unit/libelle.test.ts`,
`tests/unit/empreinte.test.ts`.

**Interfaces :**
- Produces :
  ```ts
  export function normaliserLibelle(libelle: string): string;
  export function instantDuJour(jour: string): Date;            // "2026-03-29" → minuit Europe/Paris ce jour-là
  export function jourDeParis(instant: Date): string;           // inverse
  export function empreinteOperation(compteId: string, jour: string, montantCentimes: number, rang: number): string; // sha256 hex
  ```
- `normaliserLibelle` : majuscules, accents retirés, toute suite de chiffres (avec `/ . - :` internes) retirée,
  ponctuation remplacée par une espace, espaces réduits. Exemple fabriqué : `"Prlv SEPA Énergie Exemple 12/03 réf. 889123"`
  → `"PRLV SEPA ENERGIE EXEMPLE REF"`.

- [ ] **Step 1 : Tests** : l'exemple ci-dessus ; deux libellés ne différant que par des chiffres donnent le même
  résultat ; chaîne vide → `""` ; `instantDuJour("2026-03-29")` et `("2026-10-25")` (changements d'heure) redonnent le
  même jour par `jourDeParis` ; l'empreinte change avec chacun des 4 paramètres et ne dépend pas du libellé.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter (`@date-fns/tz`, comme `src/lib/dates.ts`). **Step 4 :** PASS.
- [ ] **Step 5 :** commit `feat(comptes): libellé normalisé et empreinte de dédoublonnage`.

### Task 4 : Import d'un export OFX

**Files :** Create `src/lib/comptes/import-ofx.ts`, `tests/integration/import-ofx.test.ts`. Modify `src/lib/audit.ts`
(action `comptes.import`).

**Interfaces :**
- Consumes : `lireOfx`, `ErreurOfx` (T2) ; `normaliserLibelle`, `instantDuJour`, `empreinteOperation` (T3) ;
  `appliquerRegles` (T5 : en T4, importer un module `regles.ts` minimal exportant `appliquerRegles` qui ne fait rien ;
  T5 le remplit).
- Produces :
  ```ts
  export const TAILLE_MAX_RELEVE = 5 * 1024 * 1024;
  export type IssueImport =
    | { etat: "importe"; compte: string; debut: string; fin: string; ajoutees: number; dejaConnues: number; ecartees: number;
        aClasser: number; controle: "ok" | "premier_import" | "non_controle" }
    | { etat: "compte_inconnu"; finNumero: string /* 4 derniers caractères */ }
    | { etat: "refuse"; message: string };
  export async function importerOfx(octets: Buffer, utilisateurId: string, options?: { compteId?: string; nouveauCompte?: NouveauCompte }): Promise<IssueImport>;
  export type NouveauCompte = { banque: string; libelle: string; titulaire: "commun" | "jeff" | "morgane"; type: "courant" | "epargne" };
  ```
- Règles (spec §7 « Bascule », §8) :
  - Compte : recherché par `identifiantOfx`. Inconnu et aucune option → `compte_inconnu`. Avec `compteId` : le compte
    reçoit cet identifiant s'il n'en a pas ; s'il en a un autre → `refuse` (« Ce fichier vient d'un autre compte. »).
    Avec `nouveauCompte` : création, `suiviDepuis` = jour de la première opération gardée.
  - Bascule : si le compte a au moins une opération de source `classeur`, les opérations antérieures à `BASCULE` sont
    écartées (comptées dans `ecartees`).
  - Dédoublonnage : pour chaque groupe (jour, montant) du fichier, de taille `n`, compter `m` opérations de source
    `fichier` déjà en base pour ce compte, ce jour et ce montant ; insérer `max(0, n − m)` opérations, de rang `m+1`…`n`
    (dans l'ordre du fichier, à partir de la `m+1`-ième), `ON CONFLICT (empreinte) DO NOTHING`.
  - Contrôle : si le solde est `disponible` ou absent → `non_controle`. Sinon chercher le dernier `importFichier` du
    compte ayant un solde `comptable` de date `A` strictement antérieure à `B` (date du solde du fichier) ; aucun →
    `premier_import` ; sinon exiger `soldeA + somme des opérations du compte de jour ∈ ]A, B]` (après insertion) `=
    soldeB`. Échec → transaction annulée, `refuse` avec le message : « Le solde ne raccorde pas avec le relevé
    précédent (écart de X). Refaites un export dont la période recouvre celle du précédent. » et une ligne
    `importFichier` `controle = echec` écrite hors transaction.
  - Même `sha256` déjà importé avec succès → `importe` avec `ajoutees: 0` sans rien relire.
  - Tout en **une transaction** ; puis `appliquerRegles` sur les opérations ajoutées ; `journaliser` avec les seuls
    compteurs.

- [ ] **Step 1 : Tests qui échouent** (fixtures de T2 et OFX construits dans le test par un petit générateur local) :
  - fichier d'un compte inconnu → `compte_inconnu`, rien en base ; avec `nouveauCompte` → 6 opérations, `premier_import` ;
  - le même fichier une seconde fois → `ajoutees: 0`, 6 opérations en base ;
  - deux exports qui se chevauchent de 3 jours → aucune opération en double ; `controle: "ok"` ;
  - **Review Focus 3** : en base 2 opérations identiques (même jour, même montant) ; ré-export qui en contient 3 →
    exactement 3 en base, `ajoutees: 1` ;
  - **Review Focus 1** : second export qui commence 5 jours après la fin du premier, avec une opération dans le trou
    absente du fichier → `refuse`, message contenant « recouvre », aucune opération ajoutée, `importFichier.controle =
    echec` ;
  - solde `disponible` seul (`xml-220`) → `non_controle`, opérations importées ;
  - compte ayant des opérations `classeur` : les opérations de 2023 du fichier sont écartées, celles de 2024 gardées ;
  - fichier d'un autre compte déposé avec `compteId` d'un compte déjà identifié → `refuse` ;
  - **Review Focus 2** : `<html>`, tampon vide, 5 Mo + 1 octet → `refuse`, message sans nom de fichier, rien en base ;
  - 5 000 opérations fabriquées → importées en moins de 10 s (une requête d'insertion par lot, pas une par ligne).
- [ ] **Step 2 :** `pnpm test tests/integration/import-ofx.test.ts` → FAIL. **Step 3 :** implémenter. **Step 4 :** PASS.
- [ ] **Step 5 :** commit `feat(comptes): import des exports OFX avec dédoublonnage et contrôle des soldes`.

### Task 5 : Règles et classement

**Files :** Create/Modify `src/lib/comptes/regles.ts`, `tests/integration/regles.test.ts`.

**Interfaces :**
- Produces :
  ```ts
  export async function appliquerRegles(operationIds: string[]): Promise<number>;      // nombre d'opérations classées
  export type GroupeAClasser = { libelleNormalise: string; sens: "entree" | "sortie"; nombre: number; totalCentimes: number; premier: Date; dernier: Date; exemple: string };
  export async function groupesAClasser(): Promise<GroupeAClasser[]>;                  // triés par nombre décroissant
  export async function classerGroupe(g: { libelleNormalise: string; sens: "entree" | "sortie" }, cible: Cible, utilisateurId: string): Promise<number>;
  export async function reclasserOperation(operationId: string, cible: Cible, pourLesSemblables: boolean, utilisateurId: string): Promise<number>;
  export type Cible = { categorieId: string; bienId: string | null; creditId?: string | null };
  ```
- Règles (spec §9.1) : une règle correspond si `libelleNormalise` contient `motif` et que chaque condition non nulle est
  vraie. Précision = (nombre de conditions non nulles, longueur du motif), comparée dans cet ordre. La plus précise
  gagne ; égalité de précision avec des cibles différentes → l'opération reste `a_classer`. `appliquerRegles` ne touche
  **que** des opérations `a_classer`. `classerGroupe` crée la règle (`motif` = libellé normalisé, `sens`, origine
  `classement`) et classe toutes les opérations `a_classer` correspondantes en `sur`. `reclasserOperation` met
  `classeeManuellement = true` ; avec `pourLesSemblables`, crée une règle d'origine `correction` et l'applique aux
  `a_classer` semblables. Un groupe dont le libellé normalisé est vide n'est pas proposé au classement par groupe.

- [ ] **Step 1 : Tests** : classer un groupe de 36 opérations en un appel crée 1 règle et classe les 36 ; une nouvelle
  opération importée ensuite avec ce libellé arrive `sur` ; deux règles de même précision et de cibles différentes →
  `a_classer` ; la plus précise gagne (motif plus long, ou condition de compte) ; **Review Focus 4** : une opération
  reclassée à la main puis une règle contraire créée → inchangée ; opération déjà `sur` jamais modifiée par
  `appliquerRegles` ; `groupesAClasser` trié par nombre, sens séparés.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter. **Step 4 :** PASS (et `import-ofx.test.ts` toujours vert).
- [ ] **Step 5 :** commit `feat(comptes): règles de classement et classement par groupe`.

### Task 6 : Transferts internes

**Files :** Create `src/lib/comptes/virements.ts`, `tests/integration/virements.test.ts`.

**Interfaces :**
- Consumes : `classerGroupe` (T5).
- Produces :
  ```ts
  export type PropositionVirement = { sortieId: string; entreeId: string; montantCentimes: number; jourSortie: string; jourEntree: string; compteSortie: string; compteEntree: string };
  export async function propositionsVirements(): Promise<PropositionVirement[]>;
  export async function confirmerVirement(sortieId: string, entreeId: string, creerRegles: boolean, utilisateurId: string): Promise<void>;
  ```
- Règle (spec §9.2) : deux opérations `a_classer`, de précision `jour`, de montants exactement opposés, sur deux
  comptes différents, à 3 jours d'écart au plus. Une opération n'apparaît que dans une proposition (la paire la plus
  proche en date). La confirmation classe les deux en catégorie « Transfert interne », `sur`, `classeeManuellement` ;
  avec `creerRegles`, une règle par côté (libellé normalisé + sens + compte). Jamais de classement sans confirmation.

- [ ] **Step 1 : Tests** : paire à 2 jours proposée ; à 4 jours non ; même compte non ; une sortie et deux entrées
  candidates → une seule proposition, la plus proche ; après confirmation, les deux sont `sur` et ne sont plus
  proposées ; rien n'est classé sans appel à `confirmerVirement`.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter. **Step 4 :** PASS. **Step 5 :** commit `feat(comptes): transferts internes proposés`.

### Task 7 : Lecture du classeur et tables de correspondance

**Files :** Create `src/lib/classeur/lecture.ts`, `src/lib/classeur/correspondance.ts`,
`tests/unit/classeur-lecture.test.ts`. Modify `package.json` (`pnpm add exceljs`).

**Interfaces :**
- Produces :
  ```ts
  export type LigneClasseur = { numero: number; annee: number; mois: number /* 1-12 */; compte: string; categorie: string; statut: string; montantCentimes: number | null; sousCategorie: string; commentaire: string };
  export type MotifEcart = "previsionnel" | "statut_divers" | "total" | "sans_montant" | "date_illisible";
  export async function lireGrandLivre(octets: Buffer): Promise<{ lignes: LigneClasseur[]; ecartees: { numero: number; motif: MotifEcart }[] }>;
  export const Correspondance = z.object({ … });   // schéma zod ci-dessous
  export function proposerCorrespondance(lignes: LigneClasseur[], existante?: Correspondance): Correspondance;
  ```
- Lecture (spec §5, §7) : onglet nommé exactement `COMPTES` ; chercher la ligne d'en-tête dont les cellules sont
  `Année | Mois | Compte | Catégorie | Statut | Montant | Sous-Catégorie | Commentaires` (insensible à la casse et aux
  accents ; attendue vers la ligne 26, non figée) ; lire les lignes suivantes. Valeur d'une cellule à formule = son
  résultat mis en cache. Mois : nombre 1-12 ou nom français (`janvier`…, abréviations, toute casse). Montant : nombre
  du tableur converti en centimes par arrondi de `valeur × 100` (seul endroit où un flottant est lu ; arrondi au centime).
  Statut « passé » toutes casses = gardée ; « prévisionnel » → écartée `previsionnel` ; autre statut non vide →
  `statut_divers` ; ligne dont le compte ou la catégorie vaut « total… » → `total` ; montant vide → `sans_montant`.
  **Aucun autre onglet n'est ouvert.**
- Correspondance (fichier JSON hors dépôt, écrit par l'import à blanc, complété par Jeff) :
  ```ts
  { comptes: Record<string /* libellé du classeur */, { decision: "a_decider" | "exclu" | "compte"; banque?: string; libelle?: string; titulaire?: "commun"|"jeff"|"morgane"; type?: "courant"|"epargne"; closLe?: string /* "AAAA-MM", compte fermé depuis */ }>,
    categories: Record<string /* écriture du classeur */, { decision: "a_decider" | "valide"; categorie: string; nature: Nature; bien: string | null }>,
    lignesDiverses: Record<string /* numéro de ligne */, "a_decider" | "importer" | "ignorer"> }
  ```
  `proposerCorrespondance` regroupe les écritures qui ne diffèrent que par la casse, les espaces et les accents sous la
  même proposition ; découpe « titulaire - bien nature » pour proposer `bien` (nom présent dans la table `bien`, passé en
  paramètre par l'appelant) et `nature` (`Revenus`→`revenu`, `Charges`→`charge`, `Travaux`→`travaux`,
  `Bien`→`acquisition`, `PASSIF Vie`→`vie_courante`, `PASSIF Confort`→`confort`, `Transfert interne`→`transfert_interne`,
  `Regul`→`regularisation`, sinon `divers`). Tout ce qui est proposé est `a_decider` ; une entrée déjà présente dans
  `existante` est conservée telle quelle.

- [ ] **Step 1 : Tests** (classeur fabriqué en mémoire avec `exceljs` dans le test : onglets `COMPTES`, `Divers`,
  en-tête en ligne 26, 12 lignes couvrant chaque cas) : nombre de lignes gardées et motifs d'écart attendus ; `12,34`
  → `1234` et `-0,005` arrondi ; « PASsé » gardée ; mois « Mars » → 3 ; onglet `COMPTES` absent → erreur claire ;
  en-tête introuvable → erreur claire ; **un espion vérifie que la feuille `Divers` n'est jamais lue** ;
  `proposerCorrespondance` regroupe `"JM - chessy Charges"` et `"JM - Chessy  Charges"`, propose `bien: "Chessy"`,
  `nature: "charge"`, et conserve une entrée `valide` existante.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter. **Step 4 :** PASS.
- [ ] **Step 5 :** commit `feat(classeur): lecture du grand livre et tables de correspondance`.

### Task 8 : `pnpm jg:import-classeur`

**Files :** Create `src/lib/classeur/import.ts`, `scripts/import-classeur.ts`, `tests/integration/import-classeur.test.ts`.
Modify `package.json` (script `jg:import-classeur`), `tests/unit/questions-reference.test.ts` n'est pas touché
(`estDansLeDepot` est réutilisé depuis `src/lib/assistant/notation.ts`).

**Interfaces :**
- Consumes : T7 ; `empreinteOperation`, `instantDuJour` (T3).
- Produces :
  ```ts
  export type CompteRenduClasseur = { parAnnee: Record<number, { lues: number; importees: number; aClasser: number; ecartees: Record<string, number>; entreesCentimes: number; sortiesCentimes: number }>; aDecider: number };
  export async function importerClasseur(octets: Buffer, correspondance: Correspondance, appliquer: boolean): Promise<CompteRenduClasseur>;
  ```
- Ligne de commande : `pnpm jg:import-classeur <fichier.xlsx> [--correspondance <fichier.json>] [--appliquer]`.
  Fichier dans le dépôt → code 2 (les deux fichiers). Correspondance par défaut : `<fichier>.correspondance.json` à
  côté du classeur. Sans `--appliquer` : rien n'est écrit en base ; le fichier de correspondance est créé ou complété
  (jamais d'entrée existante modifiée) ; le compte rendu est affiché (compteurs et totaux par année, **aucune ligne
  détaillée, aucun libellé**). Avec `--appliquer` : refus (code 2) s'il reste un `a_decider`, sinon import.
- Règles (spec §7) : comptes `exclu` → lignes écartées (`compte_exclu`) ; `compte` → `compteBancaire` créé ou retrouvé
  par (banque, libellé), `suiviDepuis` = premier mois importé, `closAt` = fin du mois `closLe` s'il est donné (un compte fermé n'est
  alors plus signalé comme manquant) ; catégories et biens créés ou retrouvés par nom ; ligne
  sans catégorie → `a_classer` ; sinon `sur` ; date = 1er du mois (Paris), `precisionDate = "mois"` ; libellé d'origine =
  sous-catégorie ; lignes diverses `importer` traitées comme « passé ». Empreinte = `empreinteOperation(compteId,
  "AAAA-MM-01", montant, rang)` préfixée `classeur:` ; le rang départage les lignes identiques (même compte, mois,
  montant) dans l'ordre du classeur.
- Idempotence : en une transaction, insérer les empreintes nouvelles (`ON CONFLICT DO NOTHING`), supprimer les
  opérations de source `classeur` dont l'empreinte n'est plus produite **sauf** si `classeeManuellement`, ne pas toucher
  aux autres. Une opération existante garde donc sa catégorie corrigée.

- [ ] **Step 1 : Tests** : à blanc → 0 opération en base, compte rendu rempli, `aDecider > 0` ; `appliquer` avec un
  `a_decider` restant → lève ; import complet → totaux par année et par compte égaux à ceux calculés dans le test sur
  les lignes gardées, **au centime** ; aucune ligne « prévisionnel », aucun compte exclu en base ; relance → même nombre
  d'opérations ; **Review Focus 4** : opération reclassée à la main, relance → catégorie conservée ; une ligne retirée
  du classeur puis relance → opération supprimée ; les opérations de source `fichier` ne bougent pas.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter (script sur le modèle de `scripts/questions-reference.ts`). **Step 4 :** PASS.
- [ ] **Step 5 :** commit `feat(classeur): import du grand livre en ligne de commande`.

### Task 9 : Chiffres de l'écran et couverture

**Files :** Create `src/lib/comptes/totaux.ts`, `src/lib/comptes/couverture.ts`,
`tests/integration/totaux-comptes.test.ts`, `tests/integration/couverture.test.ts`.

**Interfaces :**
- Produces :
  ```ts
  export type Vue = { type: "foyer" } | { type: "maison" } | { type: "locatif"; bienId?: string };
  export type LigneCategorie = { categorieId: string | null; nom: string /* « À classer », « Non réparti » inclus */; totalCentimes: number; nombre: number; decoupage?: { capitalCentimes: number; interetsCentimes: number; assuranceCentimes: number } };
  export type ChiffresMois = { entreesCentimes: number; sortiesCentimes: number; resultatCentimes: number; entrees: LigneCategorie[]; sorties: LigneCategorie[]; aClasser: number;
    solde: { centimes: number; au: Date } | null /* vue foyer seulement */; incomplet: string[] /* libellés des comptes non couverts */ };
  export async function chiffresDuMois(vue: Vue, annee: number, mois: number): Promise<ChiffresMois>;
  export async function operationsDe(vue: Vue, annee: number, mois: number, sens: "entree" | "sortie", categorieId: string | null): Promise<OperationAffichee[]>;
  export type OperationAffichee = { id: string; date: Date; precisionDate: "jour" | "mois"; libelle: string; montantCentimes: number; compte: string; categorie: string | null; bien: string | null; etat: "sur" | "a_classer" };
  export async function comptesNonCouverts(debut: Date, fin: Date): Promise<string[]>;   // couverture.ts
  ```
- Règles (spec §6) : transfert interne compté nulle part ; `a_classer` **compté**, sous la ligne « À classer » ; vue
  maison = bien `residence_principale`, ou sans bien avec nature `vie_courante`, `confort` ou `revenu` ; vue locatif =
  bien `locatif` (filtre par bien facultatif) ; sans bien et autre nature → foyer seulement, ligne « Non réparti ».
  Solde = somme des derniers soldes `comptable` connus par compte, `au` = la plus ancienne de leurs dates ; `null` si un
  compte actif n'en a pas. Découpage : présent sur une ligne dont les opérations portent un `creditId` de crédit
  `valide` ayant une échéance ce mois-là (somme des échéances) ; sinon absent.
- Couverture : un compte est couvert sur un intervalle par (a) du mois de sa première opération `classeur` à décembre
  2023 s'il a des opérations `classeur`, (b) l'union des `[debutAt, finAt]` de ses `importFichier` réussis. Un compte est
  « non couvert » sur une période si une partie de `[max(début, suiviDepuis), min(fin, closAt ou maintenant)]` échappe
  à cette union.

- [ ] **Step 1 : Tests** (jeu fabriqué : 3 comptes, 2 biens, crédits) : totaux des trois vues égaux aux sommes écrites
  dans le test ; un transfert interne ne change ni entrées ni sorties ; une opération `a_classer` change le total et
  apparaît sous « À classer » ; ligne « Non réparti » en foyer et absente des vues maison et locatif ; filtre par bien ;
  découpage présent seulement pour un crédit `valide` avec échéance ; solde `null` hors vue foyer ; **Review Focus 5** :
  export commençant le 4 → mois incomplet avec le libellé du compte ; compte sans export sur 2025 → 12 mois incomplets ;
  compte clos avant la période → pas signalé ; compte `classeur` en 2022 → complet.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter (agrégats en SQL, pas en mémoire). **Step 4 :** PASS.
- [ ] **Step 5 :** commit `feat(comptes): chiffres par vue et périodes incomplètes`.

### Task 10 : Écran Comptes et dépôt d'un relevé

**Files :** Create `src/app/(app)/comptes/page.tsx`, `actions.ts`, `ajout-releve.tsx`, `detail-categorie.tsx`,
`tests/e2e/comptes.spec.ts`. Modify `src/components/navigation.tsx` (entrée `{ href: "/comptes", libelle: "Comptes",
aussi: ["/credits"] }` entre Accueil et Questions), `tests/e2e/preparation-globale.ts` (jeu de données fabriqué),
`src/middleware` si la liste des chemins protégés est explicite (`tests/unit/chemins-publics.test.ts`).

**Interfaces :**
- Consumes : `chiffresDuMois`, `operationsDe` (T9) ; `importerOfx`, `TAILLE_MAX_RELEVE` (T4) ; `reclasserOperation` (T5).
- Produces (actions) : `importerReleveAction(formData): Promise<IssueImport>` (champs `fichier`, et au second passage
  `compteId` ou `banque`/`libelle`/`titulaire`/`type`) ; `reclasserOperationAction(formData): Promise<void>` (champs
  `operationId`, `categorieId`, `bienId`, `semblables`).
- Écran (spec §10, maquette) : adresse `/comptes?vue=foyer|maison|locatif&bien=<id>&mois=AAAA-MM` (défaut : foyer, mois
  courant) ; sélecteur de mois (précédent / suivant), onglets de vue, filtre par bien en vue locatif ; cartes « Résultat
  du mois », « Entrées », « Sorties », et « Solde des comptes au JJ/MM » en vue foyer si connu ; **pas** de « Reste du
  mois », « À venir », « À regarder » (2b) ; listes Entrées et Sorties par catégorie, chaque ligne ouvre ses opérations ;
  une opération se reclasse par deux listes (catégorie, bien) et une case « Faire pareil pour les opérations
  semblables » ; bandeau « Mois incomplet : il manque <comptes> » ; lien « À classer (N) » ; lien « Année par année » ;
  bouton « Ajouter un relevé ». Une opération de précision `mois` n'affiche jamais de jour.
- Dépôt : sélection d'un ou plusieurs fichiers ; pour chacun, compte rendu en français courant (« 42 opérations
  ajoutées, 12 déjà connues, 30 à classer. Solde vérifié. » / « Premier relevé de ce compte : solde enregistré. » /
  « Solde non vérifiable pour cette banque. ») ; `compte_inconnu` → « À quel compte appartient ce relevé (numéro
  finissant par 1234) ? » avec la liste des comptes et « Nouveau compte ». Les erreurs inattendues sont rattrapées,
  message générique, `console.error` sans donnée.

- [ ] **Step 1 : e2e qui échoue** (projets pc et telephone, compte dédié par projet via `compteDuProjet`) : la page
  affiche les totaux du jeu fabriqué ; clic sur une catégorie → ses opérations ; passage en vue locatif → totaux du
  locatif ; dépôt de `tests/fixtures/ofx/xml-202.ofx` sur un compte inconnu → question du compte → création → compte
  rendu « 6 opérations ajoutées » ; second dépôt → « 6 déjà connues » ; dépôt d'un fichier texte → message de refus ;
  reclassement d'une opération → le total de l'ancienne catégorie baisse ; page sans session → redirection connexion.
- [ ] **Step 2 :** `pnpm exec playwright test tests/e2e/comptes.spec.ts --project pc --trace off` → FAIL.
- [ ] **Step 3 :** implémenter. **Step 4 :** PASS sur pc et telephone ; `pnpm verifier` vert.
- [ ] **Step 5 :** commit `feat(comptes): écran Comptes et dépôt des relevés`.

### Task 11 : Écran « À classer »

**Files :** Create `src/app/(app)/comptes/a-classer/page.tsx` ; Modify `comptes/actions.ts`, `tests/e2e/comptes.spec.ts`.

**Interfaces :**
- Consumes : `groupesAClasser`, `classerGroupe` (T5) ; `propositionsVirements`, `confirmerVirement` (T6).
- Produces (actions) : `classerGroupeAction(formData)` (`libelle`, `sens`, `categorieId`, `bienId`, ou
  `nouvelleCategorie` + `nature`) ; `confirmerVirementAction(formData)` (`sortieId`, `entreeId`, `toujours`).
- Écran : en tête, les transferts proposés (« 500,00 € sortis de <compte A> le 3, entrés sur <compte B> le 4 : c'est un
  virement entre vos comptes ? » avec un seul bouton « Oui » : une proposition non confirmée reste affichée tant que
  ses opérations ne sont pas classées autrement) ; puis les groupes, du plus fourni au moins fourni : exemple de libellé,
  « 36 opérations, de janvier 2024 à novembre 2026 », total, listes catégorie et bien, bouton « Classer ». Création
  d'une catégorie possible sur place (nom + nature parmi une liste en français courant). État vide : « Tout est classé. »

- [ ] **Step 1 : e2e qui échoue** : classer un groupe fait disparaître le groupe et baisse le compteur de l'écran
  Comptes d'autant ; confirmer un virement retire la paire ; classer autrement l'une des deux opérations retire aussi la proposition ; état vide affiché quand tout est classé.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter. **Step 4 :** PASS (pc et telephone). **Step 5 :** commit
  `feat(comptes): écran À classer par groupes`.

### Task 12 : Année par année

**Files :** Create `src/lib/comptes/comparaison.ts`, `src/app/(app)/comptes/annees/page.tsx`,
`tests/integration/comparaison.test.ts` ; Modify `tests/e2e/comptes.spec.ts`.

**Interfaces :**
- Consumes : `Vue` (T9), `comptesNonCouverts` (T9).
- Produces :
  ```ts
  export type Comparaison = { annees: number[]; incompletes: Record<number, string[]>;
    parCategorie: { nom: string; sens: "entree" | "sortie"; parAnnee: Record<number, number> }[];
    parMois: { mois: number; parAnnee: Record<number, { entreesCentimes: number; sortiesCentimes: number; resultatCentimes: number }> }[];
    totaux: Record<number, { entreesCentimes: number; sortiesCentimes: number; resultatCentimes: number; ecartResultatCentimes: number | null }> };
  export async function comparaisonAnnuelle(vue: Vue): Promise<Comparaison>;
  ```
- Années de la première opération à l'année en cours ; l'année en cours est toujours marquée incomplète (« en
  cours ») ; `ecartResultatCentimes` = résultat − résultat de l'année précédente, `null` pour la première année **ou si
  l'une des deux années est incomplète** (on ne compare pas une année complète à une année trouée).

- [ ] **Step 1 : Tests** : jeu sur 2019-2026 → 8 années ; totaux égaux aux sommes du test ; **Review Focus 5** : année
  avec un compte non couvert → dans `incompletes` avec le libellé, écart `null` pour elle et pour la suivante ; mêmes
  règles de vue que T9 ; e2e : la page affiche les années, la mention « incomplet : <compte> » et bascule de vue.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter (tableaux défilant horizontalement sur téléphone). **Step 4 :** PASS.
- [ ] **Step 5 :** commit `feat(comptes): comparaison année par année`.

### Task 13 : Crédits

**Files :** Create `src/lib/credits/echeancier.ts`, `src/lib/credits/service.ts`, `src/app/(app)/credits/page.tsx`,
`actions.ts`, `formulaire-credit.tsx`, `credits/[id]/page.tsx`, `tests/unit/echeancier.test.ts`,
`tests/integration/credits.test.ts`, `tests/e2e/credits.spec.ts`.

**Interfaces :**
- Produces :
  ```ts
  export type FicheCredit = { capitalCentimes: number; tauxPcm: number; dureeMois: number; debut: string /* "AAAA-MM" */; differeMois: number; differeType: "aucun" | "partiel" | "total"; mensualiteCentimes: number; assuranceCentimes: number };
  export type Echeance = { mois: string; capitalCentimes: number; interetsCentimes: number; assuranceCentimes: number; restantDuCentimes: number };
  export function calculerEcheancier(f: FicheCredit): Echeance[];
  export function ecartAuRepere(e: Echeance[], repere: { centimes: number; mois: string }): number | null;   // CRD calculé − CRD saisi
  export async function enregistrerCredit(saisie: SaisieCredit, utilisateurId: string): Promise<string>;      // état a_valider, échéancier (re)calculé
  export async function validerCredit(creditId: string, utilisateurId: string): Promise<void>;
  export async function lierMensualites(creditId: string, g: { libelleNormalise: string }, utilisateurId: string): Promise<number>;  // règle avec creditId
  ```
- Calcul, **en entiers uniquement** : intérêts du mois = `arrondi(restantDu × tauxPcm / 1 200 000)` (division entière
  avec arrondi au plus proche, en `BigInt` ou par reste, sans flottant). Différé `partiel` : capital 0, intérêts payés.
  Différé `total` : capital 0, intérêts **ajoutés** au restant dû (ligne à intérêts 0 payés, restant dû croissant).
  Ensuite : capital = `mensualite − intérêts` ; dernière échéance = solde du restant dû (mensualité ajustée) ;
  l'échéancier s'arrête quand le restant dû atteint 0 ou à `dureeMois` échéances (le restant éventuel reste affiché).
  Si `mensualite ≤ intérêts` du premier mois d'amortissement → erreur de saisie « La mensualité ne couvre pas les
  intérêts. ».
- Pages (spec §10, §11) : `/credits` liste les fiches (libellé, banque, bien, état « à valider » / « validée », capital
  restant dû du mois courant) et « Ajouter un crédit » ; formulaire en français courant, champs de `FicheCredit` plus
  libellé, banque, bien (facultatif), point de repère (capital restant dû et sa date), montants saisis en euros
  (`parserEuros`), taux saisi en pourcentage (« 1,35 ») converti en `tauxPcm` sans flottant ; `/credits/[id]` montre la
  fiche, l'écart au repère (« L'échéancier calculé diffère de 12,40 € du capital restant dû indiqué par la banque au
  10/12/2026. »), l'échéancier par année repliable (capital, intérêts, assurance, restant dû), totaux d'intérêts et
  d'assurance payés et restants, bouton « Valider la fiche », et « Rattacher les prélèvements » (choix d'un groupe de
  libellés parmi les sorties). Une fiche non validée ne fournit aucun découpage (T9).

- [ ] **Step 1 : Tests unitaires** : prêt fabriqué 12 000,00 € à 1,200 % sur 12 mois, mensualité 1 006,52 € → 12
  échéances, somme des capitaux = 1 200 000, premier mois intérêts = 1 200, restant dû final 0 ; différé partiel de 3
  mois → 3 lignes à capital 0 ; différé total de 2 mois → restant dû supérieur au capital après 2 mois ; mensualité
  trop basse → lève ; `ecartAuRepere` 0 sur un point de l'échéancier, `null` hors période ; taux « 1,35 » → `1350`,
  « 1,3555 » refusé.
- [ ] **Step 2 : Tests d'intégration** : `enregistrerCredit` écrit la fiche `a_valider` et son échéancier ; modifier la
  fiche recalcule (upsert sur (`creditId`, `mois`), échéances en trop supprimées) et repasse en `a_valider` ;
  `lierMensualites` pose `creditId` sur les opérations du groupe et crée la règle ; `chiffresDuMois` ne donne un
  découpage qu'après `validerCredit`, et ce découpage égale la ligne de l'échéancier du mois.
- [ ] **Step 3 :** FAIL sur les deux. **Step 4 :** implémenter. **Step 5 :** PASS ; e2e : créer une fiche, voir
  l'écart, valider, la voir « validée » dans la liste. **Step 6 :** commit `feat(credits): fiches de crédit et échéancier calculé`.

### Task 14 : Exploitation, recette et documentation

**Files :** Modify `docs/exploitation.md` (partie « Bloc 2a »), `CLAUDE.md` (état du dépôt, commande
`jg:import-classeur`, paragraphe d'architecture « Comptes ») ; Create `docs/recette/bloc-2a.md`.

- [ ] **Step 1 :** `docs/exploitation.md` : procédure d'import du classeur sur clawhost (copier le classeur hors dépôt,
  lancer à blanc dans le conteneur de l'appli, compléter le fichier de correspondance avec `vi`, relancer avec
  `--appliquer`, comparer les totaux par année) ; consigne d'export OFX **avec recouvrement**, au moins tous les trois
  mois pour la banque à fenêtre de six mois ; que faire quand un relevé est refusé pour solde ; sauvegarde (rien de
  nouveau : tout est en base). Exemples avec `vi`, formes de commandes déjà en usage dans ce fichier.
- [ ] **Step 2 :** `docs/recette/bloc-2a.md` : une case par critère du §14 de la spec, plus : deux exports réels
  successifs par banque (contrôle des soldes observé, y compris la banque à solde « disponible »), import réel du
  classeur comparé au classeur année par année, premier classement des groupes chronométré, une fiche par crédit
  validée avec son écart au repère noté, vérification sur téléphone, et la liste des mois incomplets attendus (§7
  « Trous ») constatée à l'écran.
- [ ] **Step 3 :** `pnpm verifier`, `pnpm test:e2e -- --trace off`, `pnpm test:bats` → verts.
- [ ] **Step 4 :** commit `docs(bloc2a): exploitation, recette et mise à jour de CLAUDE.md`.

---

## Hors plan (rappel de la spec)

Synchro bancaire, prélèvements à venir, « À regarder », analyse des crédits par l'IA : livraison 2b. Lecture des
relevés PDF pour combler les trous : décision après la recette de 2a. Rapprochement avec les factures : après le 1b.
