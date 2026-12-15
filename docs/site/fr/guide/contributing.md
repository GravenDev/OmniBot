# Contribuer

Les contributions sont les bienvenues de tous — membres de la communauté Graven - Développement et staff. Ce projet est développé pour et par la communauté Discord [Graven - Développement](https://discord.gg/graven).

## Pour commencer

1. Forkez le dépôt sur GitHub
2. Clonez votre fork
3. Configurez l'environnement de développement (voir [Pour commencer](./getting-started))
4. Créez une branche pour votre travail

```bash
git checkout -b feat/ma-fonctionnalite
```

## Conventional Commits

Les messages de commit doivent suivre le format [Conventional Commits](https://www.conventionalcommits.org/). Ceci est imposé par **commitlint**, via un hook lefthook commit-msg et sur chaque pull request. Les pull requests sont fusionnées par rebase : chaque titre devient une ligne du changelog de la release. Il dit ce que le commit change, jamais l'étape de travail (« wip », « suites de la revue » sont refusés). Les lignes de changelog qu'une pull request ajoutera s'affichent en commentaire, ou dans le résumé de son exécution CI quand elle vient d'un fork.

```
type(scope): description

feat(thread-creator): ajouter file d'attente de création
fix(config): gérer les valeurs undefined dans le handler number
docs(commands): expliquer le flux d'autocomplétion
chore(deps): mettre à jour pnpm vers v11
```

### Types autorisés

| Type       | Utilisation                                               |
| ---------- | --------------------------------------------------------- |
| `feat`     | Une nouvelle fonctionnalité                               |
| `fix`      | Une correction de bug                                     |
| `chore`    | Maintenance, dépendances, outillage                       |
| `docs`     | Changements de documentation                              |
| `refactor` | Restructuration du code sans changement de fonctionnalité |
| `test`     | Ajout ou mise à jour de tests                             |
| `ci`       | Changements de configuration CI/CD                        |

## Avant d'ouvrir une PR

Exécutez ces vérifications localement — les mêmes vérifications sont effectuées dans la CI :

```bash
pnpm build                  # Doit réussir
pnpm test                   # Tous les tests doivent passer (unitaire + intégration)
pnpm exec oxlint --deny-warnings  # Aucun avertissement de lint
pnpm exec oxfmt --check     # Le formatage du code doit être correct
```

Pour corriger automatiquement le formatage et les problèmes de lint :

```bash
pnpm format                 # oxfmt --write + oxlint --fix --fix-suggestions
```

## Workflow de PR

1. **Branchez depuis `master`** — gardez votre branche à jour
2. **Faites des commits ciblés** — chaque commit doit représenter un changement logique
3. **Gardez les PR petites** — plus facile à reviewer, plus rapide à merger
4. **Ouvrez une PR tôt en draft** — obtenez des retours pendant que vous travaillez
5. **Assurez-vous que la CI est verte** — corrigez les échecs
6. **Demandez une review** — au moins une approbation requise

### Convention de titre de PR

Suivez le même format Conventional Commits pour les titres de PR :

```
feat(module): ajouter la fonctionnalité de journalisation des messages
fix(core): résoudre la condition de course dans la vérification des permissions
```

## Style de code

### Formatage

- **oxfmt** gère tout le formatage (remplace Prettier)
- Exécutez `pnpm format` avant de commiter
- Le hook `pre-commit` lefthook exécute oxfmt + oxlint sur les fichiers stagés

### Linting

- **oxlint** applique les règles de qualité de code
- Exécutez `pnpm exec oxlint --deny-warnings` pour vérifier
- Certains avertissements peuvent être corrigés automatiquement avec `pnpm format`

### Imports

- Entre répertoires : utilisez les subpath imports `#` (`#lib/module/config.js`, `#core/...`, `#modules/<module>/...`)
- Même répertoire ou en dessous : utilisez les imports relatifs (`./fichier.js`, `./commands/x.command.js`)
- Jamais `../` : le lint le refuse dans `src/`, chemins de `vi.mock` compris
- Incluez toujours l'extension `.js` (NodeNext)

### Nommage

- Les fichiers utilisent des suffixes de rôle : `*.command.ts`, `*.listener.ts`, `*.button.ts`, `*.service.ts`
- Les IDs de module sont en kebab-case : `thread-creator`, `mon-module`
- Les types et interfaces sont en PascalCase

## Tests

Nous utilisons **Vitest** pour les tests. Les tests sont co-localisés avec les fichiers source :

```
src/lib/module/config.ts            # Source
src/lib/module/config.test.ts       # Tests
src/core/guild-modules/services/module.service.ts
src/core/guild-modules/services/module.service.test.ts
```

### Exécuter les tests

```bash
pnpm test                    # Tous les tests
pnpm test:unit               # Tests unitaires uniquement
pnpm test:integration        # Tests d'intégration uniquement
pnpm test -- --watch         # Mode watch
```

### Écrire des tests

- **Tests unitaires** : testent la logique isolée (parseurs, utilitaires, algorithmes)
- **Tests d'intégration** : testent les interactions avec l'API Discord (mockée) et la base de données
- Les tests utilisent `vi.mock()` pour isoler les dépendances
- Consultez les tests existants pour les modèles et conventions

### Tests de mutation

[Stryker](https://stryker-mutator.io/) modifie le code un opérateur à la fois
(`<` devient `<=`, une condition devient `true`…) et vérifie qu'un test
unitaire échoue : un mutant qui survit, c'est du code que les tests exécutent
sans le vérifier. Le périmètre est `src/lib/` (sauf le dessin sur canvas, le
logger, le client Prisma et les faux objets des tests), `lint/commit-subject.js` et les scripts de
développement `copy-check`, `find-similar`, `renamed-copies`, `release-notes`, `release`, `release-words` et `source-files`,
fixé dans `stryker.config.js`.

```bash
pnpm mutation                # rapport HTML dans reports/mutation/mutation.html
```

Le premier passage est long ; les suivants ne retestent que les mutants dont
le code ou les tests ont changé (`reports/stryker-incremental.json`). La CI le
lance chaque semaine sur `master`, pas sur les pull requests : ce n'est pas un
critère de fusion. Le score et les mutants survivants sont sur le
[Stryker Dashboard](https://dashboard.stryker-mutator.io/reports/github.com/GravenDev/OmniBot/master),
et chaque passage garde son rapport HTML deux semaines en artefact.

## Trouver des tâches

- **[AUDIT.md](https://github.com/GravenDev/OmniBot/blob/master/AUDIT.md)** — suit la dette technique, les problèmes connus et les suivis
- **[GitHub Issues](https://github.com/GravenDev/OmniBot/issues)** — demandes de fonctionnalités et rapports de bugs
- **[Documents de review](https://github.com/GravenDev/OmniBot/tree/master/docs/review)** — résultats de revue de code avec éléments actionnables

## Besoin d'aide ?

- Rejoignez le serveur Discord [Graven - Développement](https://discord.gg/graven)
- Ouvrez une [Discussion GitHub](https://github.com/GravenDev/OmniBot/discussions)
- Consultez la [documentation](/) pour les guides et références
