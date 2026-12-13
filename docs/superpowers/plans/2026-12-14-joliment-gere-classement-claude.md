# Classement des cartes et prélèvements par Claude : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** la tâche `classement-ia` fait classer par Claude les groupes dont le libellé est un paiement par carte ou un
prélèvement, et garde Ollama pour tout le reste.

**Architecture:** un aiguillage par liste blanche (`familleLibelle`) en tête de tâche ; les groupes permis partent chez
Claude par lots, sous le plafond mensuel existant ; tout échec côté Claude renvoie le lot à Ollama dans le même passage.
Aucune migration, aucun écran.

**Tech Stack:** TypeScript, Vitest, Drizzle, `@anthropic-ai/sdk` (déjà présent), zod.

**Spec:** `docs/superpowers/specs/2026-12-13-joliment-gere-classement-claude-design.md`

## Global Constraints

- Seul un libellé reconnu `carte` ou `prelevement` peut sortir (liste blanche) ; toute forme inconnue reste locale.
- Claude reçoit le **libellé normalisé** (aucun chiffre), le sens, la consigne ; jamais un montant, une date, un compte.
- `JG_CLASSEMENT_CLAUDE` absente ou `0` : comportement actuel à l'identique. `1` + clé `anthropic.cle_api` : actif.
- Plafond `JG_PLAFOND_CLAUDE_MICRODOLLARS` vérifié avant chaque appel ; consommation ajoutée après, même pour un appel
  facturé en échec ; coût au tarif de `coutMicrodollars`.
- Claude en échec (panne, refus, hors schéma, plafond) : le lot est classé par Ollama. Jamais de blocage.
- Journal et audit : compteurs seulement. Identifiants, commentaires et commits en français. `pnpm verifier` passe.
- Avec `JG_CONNECTEURS_FACTICES=1`, aucun client Claude de classement n'est créé (les tests injectent le leur).

## Review Focus

1. Libellé de virement qui commence comme une carte (« VIR CARTE … ») : reste local (le préfixe est testé en tête).
2. Réponse de Claude qui ne couvre qu'une partie du lot : tout le lot repart chez Ollama, consommation comptée.
3. Plafond atteint au milieu d'un passage : les lots suivants ne tentent plus Claude.
4. Ollama en panne après des lots classés par Claude : ces lots restent écrits, la tâche échoue au message fixe.
5. `--claude` sans clé enregistrée : erreur claire, code 1, aucun appel.

---

### Task 1 : famille d'un libellé

**Files:** Create `src/lib/comptes/famille-libelle.ts` · Test `tests/unit/famille-libelle.test.ts`

**Interfaces — Produces:**
- `type FamilleLibelle = "carte" | "prelevement" | "autre"`
- `familleLibelle(libelleNormalise: string): FamilleLibelle`
- `peutSortir(libelleNormalise: string): boolean` (vrai pour `carte` et `prelevement`)

- [ ] Test : `CARTE X SUPERMARCHE EXEMPLE`, `CB COMMERCE`, `PAIEMENT CB COMMERCE`, `PAIEMENT PAR CARTE X`,
  `ACHAT CB X`, `FACTURE CARTE X` → `carte` ; `PRLV SEPA ENERGIE`, `PRELEVEMENT X`, `PRELEVEMENT EUROPEEN X` →
  `prelevement` ; `VIR SEPA M EXEMPLE`, `VIR CARTE X`, `CHEQUE`, `RETRAIT DAB`, `CARTEX`, `PAIEMENT X`, `` → `autre`.
- [ ] Implémenter par deux expressions ancrées en tête (`^(…)( |$)`), puis vérifier, puis commit.

### Task 2 : client Claude générique et activation

**Files:** Modify `src/lib/ia/claude.ts`, `src/lib/env.ts`, `src/lib/connecteurs/config.ts` · Test
`tests/unit/claude-cout.test.ts`, `tests/unit/env.test.ts`

**Interfaces — Produces:**
- `ClientClaude.repondre<T>(p: { systeme; utilisateur; schema: z.ZodType<T> }): Promise<{ reponse: T; entree; sortie; modele? }>`
- `env().JG_CLASSEMENT_CLAUDE: "0" | "1" | undefined`, `env().JG_CLAUDE_MODELE_CLASSEMENT: string | undefined`
- `obtenirClientClaudeClassement(): Promise<ClientClaude | null>` : null si la variable n'est pas `1`, si les
  connecteurs sont factices ou si la clé manque ; modèle = `JG_CLAUDE_MODELE_CLASSEMENT ?? JG_CLAUDE_MODELE`.

- [ ] Tests : `repondre` accepte un autre schéma que `schemaReponseIa` ; `JG_CLASSEMENT_CLAUDE=2` est refusée.
- [ ] Implémenter, vérifier (dont `pnpm typecheck` : les faux clients des tests de l'assistant compilent), commit.

### Task 3 : décision d'un lot par Claude

**Files:** Modify `src/lib/comptes/classement-ia.ts` (extraire le schéma et la traduction de la réponse) · Create
`src/lib/comptes/classement-claude.ts` · Test `tests/integration/classement-claude.test.ts`

**Interfaces — Consumes:** Task 1, Task 2. **Produces:**
- dans `classement-ia.ts` : `schemaClassements(ref)`, `traduireClassements(reponse, lot, ref): DecisionIa[]`
  (lève `ErreurIaReponseInvalide` si le lot n'est pas couvert), `DecisionIa.parClaude?: boolean`,
  `enregistrerDecisions` renvoie aussi `parClaude: number`.
- `TAILLE_LOT_CLAUDE = 30`
- `type IssueClaude = { type: "classe"; decisions: DecisionIa[] } | { type: "repli"; raison: "plafond" | "indisponible" | "refus" | "invalide" }`
- `deciderLotClaude(client: ClientClaude, lot: GroupePourIa[], ref: ReferentielIa): Promise<IssueClaude>`

- [ ] Tests : le message reçu ne contient que des libellés normalisés, aucun chiffre ; consommation ajoutée après
  succès ; plafond atteint → `repli/plafond` sans appel ; `ErreurClaudeIndisponible` → `repli/indisponible` ;
  `ErreurClaudeRefus` et réponse partielle → repli, consommation comptée ; un groupe `autre` dans le lot → erreur de
  programmation levée avant tout appel (garde de dernier recours).
- [ ] Implémenter, vérifier, commit.

### Task 4 : aiguillage dans la tâche du worker

**Files:** Modify `src/worker/taches/classement-ia.ts` · Test `tests/integration/classement-claude.test.ts`

**Interfaces — Consumes:** Tasks 1 à 3. `creerTacheClassementIa(opts: { ia?; claude?: () => Promise<ClientClaude | null> })`.

- [ ] Tests : lot mêlant carte, prélèvement, virement, chèque, forme inconnue → Claude ne reçoit que les deux
  premières familles, Ollama le reste ; sans client Claude → Ollama reçoit tout ; Claude en panne → Ollama classe
  aussi ces groupes ; plafond atteint au premier lot → un seul essai Claude ; Ollama en panne après Claude → les
  décisions de Claude restent, échec au message fixe ; audit `{ groupes, operations, replis, parClaude, envoyesClaude }`.
- [ ] Implémenter : Claude d'abord (sans `attendreIaLibre`, l'appel est distant), puis la boucle Ollama actuelle sur
  le reste et les replis. Après un repli `plafond` ou `indisponible`, ne plus tenter Claude dans ce passage.
- [ ] Vérifier, commit.

### Task 5 : essai à blanc `--claude`

**Files:** Modify `src/lib/comptes/classement-ia.ts` (`essayerClassementIa`), `scripts/classement-ia-essai.ts` · Test
`tests/integration/classement-claude.test.ts`

- [ ] `essayerClassementIa(ia, { …, claude?: ClientClaude })` : avec `claude`, ne rejoue que les groupes `peutSortir`,
  par `deciderLotClaude` ; repli `plafond` ou `indisponible` → `Error` au message fixe ; `refus` / `invalide` → groupes
  comptés en replis (« Divers »). Test : aucune règle ni opération écrite, les virements ne sont pas rejoués.
- [ ] Script : `--claude` (incompatible avec `--reflexion` : code 2 ; `--modele` choisit alors le modèle Claude) ;
  ignore `JG_CLASSEMENT_CLAUDE` (le drapeau est l'intention) ; sans clé : code 1 ; annonce la dépense avant, affiche la
  consommation du mois après.
- [ ] Vérifier, commit.

### Task 6 : documentation

**Files:** Modify `docs/superpowers/specs/2026-12-03-joliment-gere-bloc2-comptes-design.md` (§9.1 bis), `CLAUDE.md`,
`docs/exploitation.md` (4 bis, tableau des variables), `.env.exemple`, `deploy/env/joliment.env.exemple`,
`docs/recette/bloc-2a.md`, en-têtes des fichiers touchés.

- [ ] Rédiger, dont la mise en service (clé, variable, redémarrage), l'essai à blanc, et « Refaire passer l'IA » limité
  aux fourre-tout. `pnpm verifier` complet, commit, PR.
