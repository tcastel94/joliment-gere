# Joliment Géré

Application web de gestion du foyer, en français, pour deux comptes aux droits identiques.
Elle est construite avec Next.js 15, TypeScript et Tailwind, et se gère avec pnpm.

## Prérequis

- Node.js 22 ou plus
- pnpm (version figée dans `package.json`, via `corepack enable`)

## Démarrage

```bash
pnpm install
pnpm exec playwright install chromium   # une seule fois, pour les tests e2e
pnpm dev                                # http://127.0.0.1:3100
```

## Scripts

| Commande         | Rôle                                                  |
| ---------------- | ----------------------------------------------------- |
| `pnpm dev`       | serveur de développement (port 3100)                  |
| `pnpm build`     | construction de production                            |
| `pnpm start`     | serveur de production (`PORT` pour changer le port)   |
| `pnpm lint`      | analyse du code (ESLint)                              |
| `pnpm typecheck` | vérification des types (TypeScript)                   |
| `pnpm test`      | tests unitaires et d'intégration (Vitest)             |
| `pnpm test:e2e`  | tests de bout en bout (Playwright, PC et téléphone)   |
| `pnpm verifier`  | `lint` + `typecheck` + `test`, à passer avant commit  |
