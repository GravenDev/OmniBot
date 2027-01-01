# Contributing

Contributions are welcome from everyone — Graven - Développement community staff and members alike. This project is developed for and by the [Graven - Développement](https://discord.gg/graven) Discord community.

## Getting Started

1. Fork the repository on GitHub
2. Clone your fork
3. Set up the development environment (see [Getting Started](./getting-started))
4. Create a branch for your work

```bash
git checkout -b feat/my-feature
```

## Conventional Commits

Commit messages must follow the [Conventional Commits](https://www.conventionalcommits.org/) format. This is enforced by **commitlint**, via a lefthook commit-msg hook and on every pull request. Pull requests are merged by rebase, so each subject becomes a line of the release's changelog: it says what the commit changes, never the work step (« wip », « suites de la revue » are refused). The changelog lines a pull request will add show in a comment on it, or in its CI run's summary when it comes from a fork.

```
type(scope): description

feat(thread-creator): add paced creation queue
fix(config): handle undefined values in number handler
docs(commands): explain autocomplete flow
chore(deps): update pnpm to v11
```

### Allowed Types

| Type       | Usage                                      |
| ---------- | ------------------------------------------ |
| `feat`     | A new feature                              |
| `fix`      | A bug fix                                  |
| `chore`    | Maintenance, dependencies, tooling         |
| `docs`     | Documentation changes                      |
| `refactor` | Code restructuring without feature changes |
| `test`     | Adding or updating tests                   |
| `ci`       | CI/CD configuration changes                |

## Before Opening a PR

Run these checks locally — the same checks run in CI:

```bash
pnpm build                  # Must succeed
pnpm test                   # All tests must pass (unit + integration)
pnpm exec oxlint --deny-warnings  # No lint warnings
pnpm exec oxfmt --check     # Code formatting must be correct
```

To auto-fix formatting and lint issues:

```bash
pnpm format                 # oxfmt --write + oxlint --fix --fix-suggestions
```

## PR Workflow

1. **Branch from `master`** — keep your branch up to date
2. **Make focused commits** — each commit should represent one logical change
3. **Keep PRs small** — easier to review, faster to merge
4. **Open a draft PR early** — get feedback while you work
5. **Ensure CI is green** — fix any failing checks
6. **Request review** — at least one approval required

### PR Title Convention

Follow the same Conventional Commits format for PR titles:

```
feat(module): add message logging functionality
fix(core): resolve permission check race condition
```

## Code Style

### Formatting

- **oxfmt** handles all formatting (replaces Prettier)
- Run `pnpm format` before committing
- The `pre-commit` lefthook hook runs oxfmt + oxlint on staged files

### Linting

- **oxlint** enforces code quality rules
- Run `pnpm exec oxlint --deny-warnings` to check
- Some warnings can be auto-fixed with `pnpm format`

### Imports

- Cross-directory: use `#` subpath imports (`#lib/module/config.js`, `#core/...`, `#modules/<module>/...`)
- Same directory or below: use relative imports (`./file.js`, `./commands/x.command.js`)
- Never `../`: the lint refuses it in `src/`, in `vi.mock` paths too
- Always include the `.js` extension (NodeNext)

### Naming

- Files use role suffixes: `*.command.ts`, `*.listener.ts`, `*.button.ts`, `*.service.ts`
- Module IDs are kebab-case: `thread-creator`, `my-module`
- Types and interfaces are PascalCase

## Testing

We use **Vitest** for testing. Tests are co-located with source files:

```
src/lib/module/config.ts            # Source
src/lib/module/config.test.ts       # Tests
src/core/guild-modules/services/module.service.ts
src/core/guild-modules/services/module.service.test.ts
```

### Running Tests

```bash
pnpm test                    # All tests
pnpm test:unit               # Unit tests only
pnpm test:integration        # Integration tests only
pnpm test -- --watch         # Watch mode
```

### Writing Tests

- **Unit tests** test isolated logic (parsers, utilities, algorithms)
- **Integration tests** test interactions with Discord API (mocked) and database
- Tests use `vi.mock()` to isolate dependencies
- Check existing tests for patterns and conventions

### Mutation Testing

[Stryker](https://stryker-mutator.io/) alters the code one operator at a time
(`<` becomes `<=`, a condition becomes `true`…) and checks that a unit test
fails: a mutant that survives is code the tests run without checking it. The
scope is `src/lib/` (minus the canvas drawing, the logger, the Prisma client and the test
fakes), `lint/commit-subject.js` and the dev scripts `copy-check`, `find-similar`,
`renamed-copies`, `release-notes`, `release`, `release-words` and `source-files`, set in `stryker.config.js`.

```bash
pnpm mutation                # HTML report in reports/mutation/mutation.html
```

The first run takes a while; the next ones re-test only the mutants whose code
or tests changed (`reports/stryker-incremental.json`). CI runs it every week
on `master`, not on pull requests: it is no merge gate. The score and the
surviving mutants are on the
[Stryker Dashboard](https://dashboard.stryker-mutator.io/reports/github.com/GravenDev/OmniBot/master),
and each run keeps its HTML report two weeks as an artifact.

## Finding Tasks

- **[AUDIT.md](https://github.com/GravenDev/OmniBot/blob/master/AUDIT.md)** — tracks tech debt, known issues, and follow-ups
- **[GitHub Issues](https://github.com/GravenDev/OmniBot/issues)** — feature requests and bug reports
- **[Review docs](https://github.com/GravenDev/OmniBot/tree/master/docs/review)** — code review findings with actionable items

## Need Help?

- Join the [Graven - Développement](https://discord.gg/graven) Discord server
- Open a [GitHub Discussion](https://github.com/GravenDev/OmniBot/discussions)
- Check the [documentation](/) for guides and reference
