# Joliment Géré — Refonte de l'interface (direction A) — Plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** Toute l'interface de Joliment Géré reprend la direction A validée (« Calme et chaleureux ») : accueil en tableau de
bord animé avec les vraies données, puis Questions, Documents, Mail, Document, Connexion, Réglages et navigation.

**Architecture :** Jetons de couleur et police Manrope dans `src/app/globals.css` et `src/app/layout.tsx` ; petite bibliothèque
de composants `src/components/jg/` (serveur par défaut, client seulement pour l'animation et l'interaction) ; une fonction
serveur `donneesAccueil()` calcule tout l'accueil en SQL. Les écrans existants sont réécrits en gardant leurs actions serveur,
leurs URL et leurs règles.

**Tech Stack :** Next.js 15 App Router, Tailwind v4, shadcn/ui (base existante), `lucide-react`, `next/font/google` (Manrope),
Drizzle, Vitest, Playwright.

**Spec :** `docs/superpowers/specs/2026-11-29-joliment-gere-refonte-interface-design.md`. **Maquettes sources** (font foi pour
la mise en page, les couleurs, les textes fixes, les animations) : `.superpowers/maquettes/project/{Main,Questions,Documents,
Mail,Document,Connexion,Reglages,Telephone}.dc.html` (HTML lisible : styles en ligne + `renderVals()`).

## Global Constraints

- Toutes les règles de `CLAUDE.md` : français partout (UI, identifiants, commits), `exigerSession()` dans chaque page protégée et
  chaque action serveur, jamais d'helper non-action exporté d'un fichier `"use server"`, pnpm, Drizzle, `pnpm verifier` vert à la
  fin de chaque tâche, intégration et e2e jamais en parallèle, comptes e2e par projet (`compteDuProjet`).
- Aucune donnée fictive affichée comme réelle : les noms, montants et compteurs des maquettes sont illustratifs ; seuls les
  textes fixes de la spec §5 et des maquettes (titres, boutons, états vides, « Bientôt ici ») sont recopiés. Une donnée absente
  s'affiche « — » ou « pas encore », jamais 0 trompeur.
- Textes réglementaires inchangés : « La réponse locale n'est pas possible. Demander à Claude ? Les extraits concernés seront
  envoyés à Anthropic. » (Oui / Non) ; « Je n'ai rien trouvé dans vos documents. ».
- Palette (clair / sombre) : fond `#f4f6fa` / `#0e141d`, carte `#ffffff` / `#161e2a`, texte `#142033` / `#e8eef6`, discret
  `#5b6678` / `#9aa7b8`, trait `#dfe5ee` / `#263244`, douce `#eef3fa` / `#1e2938`, lien `#1f6fd1` / `#7cb8ff`, accent `#4A9EFF`
  avec texte `#08182e` dessus, vert `#3bb273`, orange `#F5A524`, bandeau vedette `linear-gradient(135deg,#2f7fe0,#4a9eff)`
  (sombre `#2b78d6 → #4a9eff`). Police Manrope 400–800.
- Accessibilité : texte ≥ 4,5:1 sur son fond, cibles ≥ 44 px, vrais `<button>` / `<a href>` / `<label>`, `aria-label` sur les
  boutons à icône seule, onglets `role="tablist"`/`tab` avec `aria-selected`, interrupteur `role="switch"` avec `aria-checked`.
- **Mouvement réduit** : avec `prefers-reduced-motion: reduce`, aucune animation ni transition (classes d'animation neutralisées,
  compteurs affichés directement à leur valeur finale).
- Contrat du thème inchangé : valeurs `clair` / `sombre` / `systeme`, classe `.dark`, `data-theme="systeme"`, action existante
  d'enregistrement du thème.
- Le service worker ne met jamais en cache une page authentifiée ni `/api/*` (aucun changement de `public/sw.js`).
- Les `data-testid` existants utilisés par l'e2e (`nav-laterale`, `nav-bas`, `compteurs`, `a-regarder`, `texte-mail`) sont
  conservés.

## Review Focus

1. **Base vide ou partielle** (aucun mail, pas de curseur IMAP, aucune question, aucun document) : l'accueil s'affiche sans
   erreur, avec les états vides de la spec → test d'intégration Tâche 3 et e2e Tâche 4.
2. **Mouvement réduit** activé sur le téléphone : aucune animation, les compteurs montrent la valeur finale → e2e Tâche 4
   (`reducedMotion: "reduce"`).
3. **Thème sombre et « comme l'appareil »** : tous les écrans lisibles, contraste respecté → test unitaire des contrastes
   Tâche 1 et e2e thème existant (Tâche 7).
4. **Téléphone étroit (390 px)** : barre du bas, aucune barre de défilement horizontale sur l'accueil, Questions et Documents →
   e2e projet `telephone` Tâches 4 à 6 (`document.documentElement.scrollWidth <= innerWidth`).
5. **Très grands nombres et longs titres** (112 245 mails, objet de 200 caractères) : formatage français, troncature sans
   débordement → tests Tâches 3 et 4.

---

## Structure des fichiers

```
src/app/globals.css · src/app/layout.tsx                     # jetons, police Manrope, mouvement réduit
src/lib/theme/jetons.ts                                        # palette (source des valeurs testées)
src/components/jg/{carte,bandeau,bouton,puce,pastille,point-etat,anneau,barre,compteur,onglets,etiquette,
                   interrupteur,etat-vide,entete-page,bouton-theme}.tsx
src/components/navigation.tsx                                  # barre latérale PC + barre du bas téléphone
src/app/(app)/layout.tsx
src/lib/accueil/donnees.ts                                     # donneesAccueil()
src/app/(app)/page.tsx                                         # accueil
src/app/(app)/questions/{page.tsx,formulaire-question.tsx}
src/app/(app)/documents/{page.tsx,ajout-document.tsx,decision-mail.tsx} · documents/[id]/page.tsx · mails/[id]/page.tsx
src/app/connexion/{page.tsx,formulaire-connexion.tsx}
src/app/(app)/reglages/page.tsx · src/components/{selecteur-theme,secours-claude}.tsx · src/lib/auth/sessions.ts (listerSessions)
tests/unit/contrastes.test.ts · tests/integration/accueil.test.ts · tests/integration/sessions-liste.test.ts
tests/e2e/accueil.spec.ts (+ adaptations des specs existantes)
```

---

### Task 1 : Jetons, police et composants de base

**Files :**
- Create : `src/lib/theme/jetons.ts`, `src/components/jg/*.tsx` (liste ci-dessous)
- Modify : `src/app/globals.css`, `src/app/layout.tsx`
- Test : `tests/unit/contrastes.test.ts`

**Interfaces :**
- Produces :
  - `export const PALETTE: { clair: Jetons; sombre: Jetons }` avec `Jetons = { fond, carte, texte, discret, trait, douce, lien,
    accent, surAccent, vert, orange }` (valeurs du §Global Constraints) ; `export function contraste(a: string, b: string): number`
    (rapport WCAG entre deux couleurs hex).
  - CSS : les variables shadcn existantes (`--background`, `--card`, `--foreground`, `--muted-foreground`, `--border`,
    `--muted`, `--primary`, `--primary-foreground`, `--lien`) prennent les valeurs de la palette via `light-dark()` ; ajout de
    `--douce`, `--vedette`, `--vert`, `--orange`, `--ombre-carte` et des utilitaires Tailwind correspondants
    (`bg-douce`, `bg-vedette`…) ; classes d'animation `jg-entree` (apparition montante, `animation-delay` passé en style),
    `jg-pulse`, `jg-trace` ; bloc `@media (prefers-reduced-motion: reduce)` qui neutralise animations et transitions.
  - Police : `Manrope` (`next/font/google`, `subsets: ["latin"]`, `display: "swap"`, variable CSS `--font-sans`).
  - Composants (props minimales, documentées en en-tête ; tous serveur sauf mention) : `Carte({ titre?, variante?: "normale" |
    "douce" | "pointillee", delai?: number, className?, children })`, `Bandeau({ children })`, `Bouton` (re-export stylé de
    `components/ui/button` avec variantes `primaire` / `secondaire` / `discret`, hauteur ≥ 44 px, utilisable en lien via
    `asChild`), `Puce`, `Pastille({ icone, ton? })`, `PointEtat({ etat: "ok" | "attention" | "inactif", pulse? })`,
    `Anneau({ valeur: number /* 0..1 */, libelle: string, ton? })` (client, se remplit à l'affichage), `Barre({ valeur })`,
    `Compteur({ valeur: number })` (client, défile de 0 à `valeur` en ~1,2 s, format `fr-FR`, valeur finale directe si mouvement
    réduit), `Onglets({ onglets: { id, libelle, nombre?, href }[], actif })` (liens, `role="tablist"`), `Etiquette({ ton })`,
    `Interrupteur({ coche, onBasculer, libelleId })` (client), `EtatVide({ titre, texte, illustration? })`,
    `EntetePage({ surtitre?, titre, sousTitre?, actions? })`, `BoutonTheme()` (client : bascule clair ↔ sombre en appelant
    l'action d'enregistrement du thème existante, icône Lune/Soleil, `aria-label` « Passer en thème sombre / clair »).

- [ ] **Step 1 : Test qui échoue** — `contrastes.test.ts` : pour `clair` et `sombre`, `contraste(texte, fond)`,
  `contraste(texte, carte)`, `contraste(discret, carte)`, `contraste(discret, fond)`, `contraste(lien, carte)`,
  `contraste(surAccent, accent)` ≥ 4,5 ; `contraste("#ffffff", "#000000")` ≈ 21 ; et chaque valeur de `PALETTE` apparaît dans
  `src/app/globals.css` (lecture du fichier).
- [ ] **Step 2 :** `pnpm test tests/unit/contrastes.test.ts` → FAIL.
- [ ] **Step 3 :** implémenter `jetons.ts`, le CSS, la police et les composants (aspect : maquette `Main.dc.html`).
- [ ] **Step 4 :** test vert ; `pnpm verifier` vert ; `pnpm test:e2e` toujours vert (aucun écran n'utilise encore les
  composants).
- [ ] **Step 5 : Commit** `feat(interface): jetons de la direction A, police Manrope et composants de base`

### Task 2 : Navigation et gabarit

**Files :**
- Modify : `src/components/navigation.tsx`, `src/app/(app)/layout.tsx`
- Test : `tests/e2e/interface.spec.ts` (adapté)

**Interfaces :**
- Consumes : composants Tâche 1.
- Produces : barre latérale PC (≥ 1024 px, `data-testid="nav-laterale"`) : logo (deux cercles) + « Joliment Géré », entrées
  Accueil / Questions / Documents / Réglages avec icône lucide (`House`, `MessageCircleQuestion`, `FileText`, `SlidersHorizontal`),
  entrée active surlignée (`bg-douce text-[--lien]`, `aria-current="page"`), pied « Connecté(e) en tant que <nom affiché> » ;
  barre du bas téléphone (`data-testid="nav-bas"`, icône + libellé, cibles ≥ 48 px, marge de sécurité iOS) ; gabarit : fond
  `--background`, contenu `max-width: 1180px`, padding de la maquette.

- [ ] **Step 1 : Tests e2e qui échouent** — dans `interface.spec.ts` : sur pc, la barre latérale contient le nom affiché du
  compte connecté ; l'entrée de la page courante a `aria-current="page"` ; sur téléphone, la barre du bas montre 4 libellés et
  aucun défilement horizontal (`scrollWidth <= innerWidth`).
- [ ] **Step 2 :** `pnpm exec playwright test tests/e2e/interface.spec.ts` → FAIL.
- [ ] **Step 3 :** implémenter (aspect : maquettes `Main` et `Telephone`).
- [ ] **Step 4 :** e2e vert (pc et telephone) ; `pnpm verifier` vert.
- [ ] **Step 5 : Commit** `feat(interface): navigation de la direction A`

### Task 3 : Données de l'accueil

**Files :**
- Create : `src/lib/accueil/donnees.ts`
- Test : `tests/integration/accueil.test.ts`

**Interfaces :**
- Consumes : `compterEtat()` (src/lib/documents/etat.ts), `configImap/configDrive/configPaperless/configOllama/configClaude`
  (src/lib/connecteurs/config.ts), tables `mail`, `document`, `televersement`, `question`, `utilisateur`, `curseur_imap`,
  `execution_tache`.
- Produces :
  ```ts
  export type EtatConnexion = { nom: "Gmail" | "Google Drive" | "Archive" | "Assistant local" | "Claude (secours)"; etat: "ok" | "attention" | "inactif"; texte: string };
  export type DonneesAccueil = {
    nom: string; dateDuJour: string;                 // « dimanche 29 novembre » (Paris), capitalisée à l'affichage
    phrase: string;                                  // priorité spec §5
    installation:
      | { etat: "pas_branchee"; documents: number }
      | { etat: "en_cours"; releves: number; total: number; part: number /* 0..1 */ }
      | { etat: "terminee"; gardes: number; documents: number; consultables: number };
    aVerifier: number;
    connexions: EtatConnexion[];                     // toujours 5, dans l'ordre ci-dessus
    recents: { type: "mail" | "document"; id: string; titre: string; origine: "Mail" | "Drive" | "Dépôt"; arriveLe: Date }[]; // ≤ 5
    questions: { id: string; texte: string; reponse: string | null; qui: string; poseeLe: Date }[];                         // ≤ 3
  };
  export async function donneesAccueil(utilisateurId: string, maintenant?: Date): Promise<DonneesAccueil>;
  export function dureeRelative(depuis: Date, maintenant: Date): string; // « à l'instant », « il y a 12 min », « il y a 2 h », « hier », « il y a 3 jours »
  ```
  Règles exactes : spec §5 (états d'installation a/b/c, correspondance connexions ↔ tâches, « en panne » si
  `derniere_erreur_at > derniere_reussite_at`, texte « Ne répond pas depuis <dureeRelative sans "il y a"> » ou « Ne répond pas »,
  priorité de la phrase : panne la plus ancienne → « N mails attendent votre avis. » → premier passage en cours → « Tout est à
  jour. Joliment géré. »). `recents` : mails `foyer` + documents d'origine `drive` / `depot` (jamais `piece_jointe`), par
  `cree_at` décroissant. `questions` : les 3 dernières du foyer, `reponse` tronquée à 140 caractères, `null` si non répondue.

- [ ] **Step 1 : Tests qui échouent** — base vide → `installation.etat === "pas_branchee"`, `aVerifier = 0`, 5 connexions
  `inactif`, `recents` et `questions` vides, phrase « Tout est à jour. Joliment géré. » ; curseur à `uid_bas = 500` →
  `en_cours` avec `part` exacte ; `uid_bas = 1` → `terminee` ; 3 mails `a_verifier` → phrase « 3 mails attendent votre
  avis. » ; `releve-mails` avec erreur plus récente que la réussite (et secret IMAP présent) → Gmail `attention`, phrase de
  panne prioritaire ; un document d'origine `piece_jointe` n'apparaît pas dans `recents` ; tri des `recents` par arrivée ;
  objet de 200 caractères conservé (troncature côté affichage) ; `dureeRelative` sur 5 cas.
- [ ] **Step 2 :** `pnpm test tests/integration/accueil.test.ts` → FAIL.
- [ ] **Step 3 :** implémenter (requêtes en parallèle, aucun appel réseau externe).
- [ ] **Step 4 :** tests verts ; `pnpm verifier` vert.
- [ ] **Step 5 : Commit** `feat(accueil): données réelles du tableau de bord`

### Task 4 : Page d'accueil

**Files :**
- Modify : `src/app/(app)/page.tsx`
- Test : `tests/e2e/accueil.spec.ts` (nouveau), `tests/e2e/preparation-globale.ts` (si un jeu d'accueil est nécessaire)

**Interfaces :**
- Consumes : `donneesAccueil` (Tâche 3), composants (Tâche 1).
- Produces : la page de la maquette `Main.dc.html` : en-tête (date, « Bonjour <nom> », phrase, `BoutonTheme`), bandeau
  « Que voulez-vous savoir ? » (formulaire GET `/questions`, champ `q`, bouton « Demander », 3 suggestions de la spec qui
  ouvrent `/questions?q=<suggestion>`), 3 cartes (Installation selon l'état, À vérifier avec « Trier maintenant » →
  `/documents?onglet=verifier`, Connexions), « Arrivés récemment » (liens `/mails/<id>` ou `/documents/<id>`, titre tronqué
  d'une ligne), « Vos dernières questions » (lien `/questions`), « Bientôt ici » (3 étiquettes). États vides : « Rien n'est
  encore arrivé. » et « Aucune question pour l'instant. Essayez une suggestion ci-dessus. ».

- [ ] **Step 1 : Tests e2e qui échouent** — `accueil.spec.ts` (pc et telephone) : « Bonjour <nom> » visible ; bandeau : saisir
  puis « Demander » ouvre `/questions?q=…` avec le champ prérempli ; une suggestion ouvre `/questions` avec son texte ; les
  titres « Arrivés récemment », « Vos dernières questions », « Bientôt ici » et les 5 connexions visibles ; avec
  `test.use({ reducedMotion: "reduce" })`, le compteur « À vérifier » affiche directement sa valeur et aucun élément n'a
  d'animation en cours (`getAnimations().length === 0`) ; téléphone : `scrollWidth <= innerWidth`.
- [ ] **Step 2 :** `pnpm exec playwright test tests/e2e/accueil.spec.ts` → FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** e2e vert ; `pnpm verifier` vert.
- [ ] **Step 5 : Commit** `feat(accueil): tableau de bord de la direction A`

### Task 5 : Écran Questions

**Files :**
- Modify : `src/app/(app)/questions/page.tsx`, `src/app/(app)/questions/formulaire-question.tsx`
- Test : `tests/e2e/questions.spec.ts` (adapté, assertions conservées)

**Interfaces :**
- Consumes : actions existantes (`poserQuestionAction`, `demanderAClaudeAction`, `refuserSecoursAction`), composants.
- Produces : la maquette `Questions.dc.html` : en-tête, bandeau question, indicateur « Je lis vos documents… » (trois points)
  pendant l'appel, carte réponse (texte avec les marqueurs `[n]` rendus en petites pastilles cliquables qui ancrent vers la
  carte de source `#source-n`), cartes de sources (numéro, titre, origine, date, extrait ≤ 300 caractères, lien vers la page),
  note « Réponse rédigée par Claude (Anthropic). » si externe, carte d'accord (texte réglementaire, Oui / Non), états « Je n'ai
  rien trouvé dans vos documents. », « Je n'ai pas trouvé de réponse sûre… », « Je n'ai pas pu répondre. », budget atteint,
  indisponible ; « Vos questions précédentes » : 10 dernières du foyer (texte, quand, qui).

- [ ] **Step 1 :** adapter d'abord `questions.spec.ts` aux nouveaux libellés/structure SANS retirer d'assertion, et ajouter :
  le marqueur `1` de la réponse est un lien vers `#source-1` ; l'historique liste la question posée.
- [ ] **Step 2 :** e2e → FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** e2e vert (pc et telephone) ; `pnpm verifier` vert.
- [ ] **Step 5 : Commit** `feat(questions): écran de la direction A`

### Task 6 : Documents, page d'un mail, page d'un document

**Files :**
- Modify : `src/app/(app)/documents/{page.tsx,ajout-document.tsx,decision-mail.tsx}`, `src/app/(app)/documents/[id]/page.tsx`,
  `src/app/(app)/mails/[id]/page.tsx`
- Test : `tests/e2e/documents.spec.ts` (adapté, assertions conservées)

**Interfaces :**
- Consumes : `compterEtat`, `listerMails`, `listerErreurs`, `deciderMailAction`, `deposerDocumentAction`, composants.
- Produces : maquettes `Documents`, `Mail`, `Document` : onglets Progression / À vérifier / Écartés pilotés par `?onglet=`
  (`progression` par défaut ; `verifier`, `ecartes`) avec compteurs dans les onglets ; Progression (barre d'avancement,
  4 compteurs `data-testid="compteurs"`, « À regarder » `data-testid="a-regarder"`) ; listes avec avatar d'initiale, objet,
  expéditeur, date, « toujours », Garder / Écarter / Repêcher (actions existantes), pagination conservée ; « Ajouter un
  document » en bouton accent ; page mail en deux colonnes (texte `data-testid="texte-mail"` en texte brut, pièces jointes avec
  leur état, carte « Classement » avec Écarter ce mail / Repêcher ce mail) ; page document (aperçu existant dans un fond
  doux, étiquettes, informations, Télécharger, « Poser une question dessus » → `/questions`).

- [ ] **Step 1 :** adapter `documents.spec.ts` sans retirer d'assertion, ajouter : l'onglet actif a `aria-selected="true"` ;
  `/documents?onglet=ecartes` ouvre les écartés ; téléphone : `scrollWidth <= innerWidth` sur les trois onglets.
- [ ] **Step 2 :** e2e → FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** e2e vert ; `pnpm verifier` vert.
- [ ] **Step 5 : Commit** `feat(documents): écrans de la direction A`

### Task 7 : Connexion et Réglages

**Files :**
- Modify : `src/app/connexion/{page.tsx,formulaire-connexion.tsx}`, `src/app/(app)/reglages/page.tsx`,
  `src/components/selecteur-theme.tsx`, `src/components/secours-claude.tsx`, `src/lib/auth/sessions.ts`
- Test : `tests/integration/sessions-liste.test.ts`, `tests/e2e/{connexion,interface}.spec.ts` (adaptés)

**Interfaces :**
- Produces :
  - `export async function listerSessions(utilisateurId: string): Promise<{ appareil: string; derniereActiviteAt: Date; courante: boolean }[]>`
    dans `src/lib/auth/sessions.ts` (sessions non expirées de l'utilisateur, la plus récente d'abord ; `courante` par
    comparaison avec l'identifiant de la session de la requête, passé en paramètre facultatif `sessionCouranteId?: string`).
  - Connexion : maquette `Connexion.dc.html` (visuel bleu animé avec « Tout est joliment géré chez nous », formulaire), messages
    d'erreur et de verrouillage existants dans une alerte `role="alert"`.
  - Réglages : maquette `Reglages.dc.html` (trois cartes de thème `role="radiogroup"` avec aperçu, interrupteur du secours avec
    budget du mois `etatConsommation`, « Mes appareils » depuis `listerSessions` avec « cet appareil », bouton « Se déconnecter
    de tous les appareils »).

- [ ] **Step 1 : Tests qui échouent** — `sessions-liste.test.ts` : deux sessions actives et une expirée → 2 lignes, la plus
  récente d'abord, `courante` vrai pour la bonne ; e2e : connexion (mauvais mot de passe → alerte visible ; bon → accueil) et
  réglages (choisir « Sombre » applique la classe `.dark` et persiste après rechargement ; la liste des appareils contient
  « cet appareil »).
- [ ] **Step 2 :** lancer → FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** tout vert : `pnpm verifier`, puis `pnpm test:e2e` complet (pc et telephone).
- [ ] **Step 5 : Commit** `feat(interface): connexion et réglages de la direction A`
