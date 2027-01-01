# AGENTS.md

Guidance for AI coding agents working in this repository (also a quick
orientation for humans).

## Commands

```bash
pnpm dev                  # run the bot with tsx
pnpm build                # prisma:generate + tsc
pnpm format               # oxfmt + oxlint --fix
pnpm test:coverage        # tests with coverage (coverage/lcov.info, read by SonarCloud in CI)
pnpm mutation             # Stryker mutation testing of src/lib/, the commit subject rule and the dev scripts (reports/mutation/; weekly in CI, not a gate)
pnpm render-preview <file.preview.ts> [--before <ref>]  # draw sample images, before and after a change (--all: every preview file, as CI does)
pnpm find-similar <file> [<function>...]  # existing functions that look like those of <file>
pnpm find-similar --since origin/master  # the same, for the functions a branch adds (CI adds it to the pull request's CI report comment)
pnpm copy-check --staged  # code a change copies from another module (pre-commit and CI run it)
pnpm renamed-copies --staged  # the same under other names, with jscpd: a hint (Claude Code, pre-commit and CI's report)
pnpm knip                 # unused files, exports and dependencies (CI runs it; --production also lists code only tests use)

pnpm prisma:generate      # generate Prisma client (required before build)
pnpm prisma:migrate       # create and apply a migration
pnpm prisma:studio        # open Prisma Studio

# Documentation (in docs/)
pnpm --filter omnibot-docs dev    # start VitePress dev server
pnpm --filter omnibot-docs build  # build static site
```

Run the whole stack in one command with [pitchfork](https://github.com/jdx/pitchfork) (pinned in `.mise.toml`, so `mise install` provides it):

```bash
pitchfork start bot       # starts the db daemon (docker compose, PostgreSQL 17), waits until it accepts connections, then runs the bot (pnpm dev)
pitchfork logs bot        # tail the bot logs (pitchfork tui for a dashboard)
pitchfork stop bot db     # stop the bot and the database
```

Daemons are defined in `pitchfork.toml` (`bot` depends on `db`). Requires Docker running and a `.env` file (the bot's dev script reads it). To start the database alone instead: `docker compose up -d` (PostgreSQL 17).

## Architecture

OmniBot is a modular Discord bot. The core loads modules dynamically — **no registration needed outside the module directory**, modules are auto-discovered at startup. Each module is a self-contained plugin installed/uninstalled per guild.

See [`docs/site/`](docs/site/README.md) for the full developer guide:

| Topic                      | Doc                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------- |
| Creating a module          | [docs/site/en/guide/creating-a-module.md](docs/site/en/guide/creating-a-module.md) |
| Slash commands             | [docs/site/en/guide/commands.md](docs/site/en/guide/commands.md)                   |
| Event listeners            | [docs/site/en/guide/listeners.md](docs/site/en/guide/listeners.md)                 |
| Buttons / modals / selects | [docs/site/en/guide/interactions.md](docs/site/en/guide/interactions.md)           |
| Services                   | [docs/site/en/guide/services.md](docs/site/en/guide/services.md)                   |
| Scheduled tasks            | [docs/site/en/guide/tasks.md](docs/site/en/guide/tasks.md)                         |
| Generating images          | [docs/site/en/guide/images.md](docs/site/en/guide/images.md)                       |
| Prisma / database          | [docs/site/en/guide/database.md](docs/site/en/guide/database.md)                   |
| Functional behavior        | [docs/functional.md](docs/functional.md)                                           |

The docs are also published as a VitePress site (sources in `docs/site/`) — run `pnpm --filter omnibot-docs dev` to preview.

## Key rules

- Prisma reads every `*.prisma` file under `src/` (multi-file schema): models live in the module's `<module>.prisma`, at its root, and model names must be unique across modules.
- A module's scheduled tasks go in its `tasks.ts`, at its root; purges of stored data are returned by the module's `maintenanceTasks`, not registered from `onLoad` ([docs/site/en/guide/tasks.md](docs/site/en/guide/tasks.md)).
- A service (`services/<name>.service.ts`, a class declared with `declareService`) is code that holds state or dependencies (database, Discord, an external API). Pure functions are not services: plain exported functions in a file at the module's root named after their job (`rules.ts`), grouped in a folder named after their role once there are many (like `rendering/`), with no `domain/` folder nor layers; a file mixing both gets split ([docs/site/en/guide/services.md](docs/site/en/guide/services.md)). Most existing modules predate this rule: apply it to new code and to a module a change reworks, not as renames or splits inside an unrelated fix.
- Run `pnpm prisma:generate` before building after any schema change.
- Fetch a whole guild's members with `allMembers(guild)` (or `loadAllMembers(guild)` to only fill the cache) from `#lib/discord/guild-members.js`, never `guild.members.fetch()` or a direct API call: Discord rate limits those requests per guild, and the helper shares one between modules. The `omnibot/no-whole-guild-member-fetch` lint rule (`lint/omnibot.js`) enforces it across `src/`.
- Reach Discord through discord.js's methods. A call to Discord's REST API (`client.rest` with `Routes`) for what discord.js does not implement yet goes in `src/lib/discord/polyfills/`, one file per feature, with a test that fails once discord.js ships it, so the polyfill gets deleted then. The `omnibot/discord-rest-in-polyfills` lint rule (`lint/omnibot.js`) rejects such a call, a route or a Discord API URL anywhere else in `src/`; only `src/core/boot/` (command registration, the intent check before login) and tests are exempt.
- Recognise a Discord API error with `isDiscordApiError(err)`, `isApiError(err, …codes)` or `apiErrorCode(err)` from `#lib/discord/errors.js`, and name codes with `RESTJSONErrorCodes`: never `instanceof DiscordAPIError` nor a number written by hand. Silence mentions with `NO_MENTIONS` / `NO_MENTIONS_REPLY` from `#lib/discord/mentions.js`. The `omnibot/discord-error-codes` and `omnibot/shared-no-mentions` lint rules enforce both.
- Before writing a function, look for one that already does the job, or would with a small change (a parameter, a move to `src/lib/`), and extend it rather than writing a second one: a function copied into a module drifts from the original, and the next fix lands in one copy only. Start with the Shared helpers table below, search the other modules by what the function does, and run `pnpm find-similar <file>` on the file you changed. Claude Code runs it after every Write and Edit (`.claude/settings.json`) and asks, for a new function with look-alikes, to reuse one or say why none fits; on a pull request, CI lists in its report comment the functions it adds that look like existing ones (`pnpm find-similar --since <base>`), updated on every push and never failing (from a fork, in the run's summary instead). `pnpm copy-check` refuses lines copied from another module, in the pre-commit hook and in CI; a copy kept on purpose takes a `// copy-check: allow — <reason>` comment. `pnpm renamed-copies` finds, with jscpd, the copies whose names or values were changed, which copy-check cannot see; it never refuses anything: Claude Code runs it after every Write and Edit, the pre-commit hook prints what it finds, and CI adds it to the report comment. The same comment silences it.
- An `await` inside a loop over a collection with no fixed bound (guilds, members, messages, database rows) gets a one-line comment saying why it runs in sequence: message order, a per-key queue, a Discord rate limit, a transaction, shared state. Without such a reason, run the iterations together (`Promise.allSettled`, keeping each failure apart). A database lookup per item becomes one query (`findMany` with `in`), whatever the loop does next. SonarCloud's S9382 is off (`sonar-project.properties`): its fix, `Promise.all`, breaks most of the loops it flags here.
- The core is organised by feature (`boot/`, `dispatch/`, `guild-modules/`, `config/`, `privacy/`, `pings/`, `onboarding/`, `monitoring/`), each laid out like a module, with what the whole core shares at its root (see [docs/site/en/guide/architecture.md](docs/site/en/guide/architecture.md#core-layout)). A module reaches the core only through the services the core exposes to it, named one by one in `.oxlintrc.json`: `#core/config/services/config.service.js`, `#core/guild-modules/services/module.service.js`, `#core/pings/services/mention.service.js`. Exposing another service of the core to modules means adding it to that list; the rest of the core, its other services and `#core/runtime.js` included, is its own (a module gets the client from what calls it: `run(client)`, `onLoad(client)`, `guild.client`), and a helper modules share goes in `src/lib/`. `no-restricted-imports` in `.oxlintrc.json` refuses any other `#core/…` import in `src/modules/`, dynamic `import()` included, tests included (they may also read `#core/i18n/`); `lint/core-boundary.test.ts` checks it. A module never imports another module (`omnibot/no-cross-module-import`, `vi.mock` included): what two modules need goes in `src/lib/`, which in turn imports neither `#core/…` nor `#modules/…` (its tests may read `#core/i18n/`).
- Import across directories with `#…` subpath imports (e.g. `#lib/module/config.js`, `#core/…`, `#modules/<module>/…`), never a relative path to a parent (`../…`), which `no-restricted-imports` refuses in `src/` and `omnibot/no-parent-mock-path` in `vi.mock` and its kin; keep same-directory imports relative (`./x.js`). Always keep the `.js` extension (NodeNext). Scripts in `scripts/`, which node runs without a build, import their siblings with `.ts`.

## Shared helpers

Shared code lives in `src/lib/` (imported as `#lib/…`), plus the root of `src/core/` for what the core's features share (`error-message.ts`, `core-t.ts`). `src/lib/` holds helpers without features, grouped by theme, one folder each; `testing.ts` (test fakes) stays at its root. It imports neither `#core/…` nor `#modules/…`, which both build on it (`no-restricted-imports` in `.oxlintrc.json`; its tests may read `#core/i18n/`). A new helper goes in the theme it serves, not in a new folder of its own unless no theme fits. One line per file, so the right helper is found before a copy is written; `src/lib/agents-index.test.ts` fails when a file of `src/lib/` is missing here.

### module

`#lib/module/` — what a module declares itself with; `registry.js` and `declared.js` are the machinery the core reads, which modules do not import outside their tests.

| Import                       | What it gives                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `#lib/module/command.js`     | `declareCommand` for slash commands                                                             |
| `#lib/module/config.js`      | config types, emoji resolution, channel records (`ChannelRecord…`), `formatConfigValue`         |
| `#lib/module/declared.js`    | the `Declared` type behind every `declare…`                                                     |
| `#lib/module/interaction.js` | `declareInteractionHandler` for buttons, menus and modals, with who may use them                |
| `#lib/module/listener.js`    | `declareEventListener`, `removeOnChannelDelete`: forget a module's records of a deleted channel |
| `#lib/module/module.js`      | `defineModule`                                                                                  |
| `#lib/module/registry.js`    | a module's declarations                                                                         |
| `#lib/module/service.js`     | `declareService`                                                                                |
| `#lib/module/task.js`        | `declareTask` for scheduled tasks                                                               |
| `#lib/module/version.js`     | the `Version` type                                                                              |

### discord

`#lib/discord/` — working with Discord: embed colours, errors, mentions, members, messages, permissions, and the REST calls discord.js lacks.

| Import                             | What it gives                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `#lib/discord/channel-audience.js` | channels and categories a config excludes: `isExcluded`, `excludedIdsOf`, `isNsfw`                             |
| `#lib/discord/colors.js`           | `Colors`: the embed colours shared by the core and the modules                                                 |
| `#lib/discord/errors.js`           | `isDiscordApiError`, `isApiError`, `apiErrorCode`, `isGuildSetupError`, `logGuildFailure`                      |
| `#lib/discord/guild-members.js`    | `allMembers`, `loadAllMembers`: a whole guild's members, shared between modules                                |
| `#lib/discord/guilds.js`           | `fetchGuild` (cache, else Discord, null when gone), `guildIcon`: the server's icon for a picture               |
| `#lib/discord/member-presence.js`  | `sweepStoredMembers`, `memberPresence`: stored members checked against who is still on a guild                 |
| `#lib/discord/mentions.js`         | `NO_MENTIONS`, `NO_MENTIONS_REPLY`                                                                             |
| `#lib/discord/message-content.js`  | what a Components V2 message reads and shows: `componentsText`, `componentsMedia`                              |
| `#lib/discord/moderation.js`       | `fetchMember` (null when gone), `isBanned`                                                                     |
| `#lib/discord/pagination.js`       | `pageRow`: previous / next buttons                                                                             |
| `#lib/discord/permissions.js`      | `missingBotPermissions`, `missingBotPermissionNames` (named for a refusal), `canReplyWithFile`                 |
| `#lib/discord/players.js`          | `resolvePlayers`: member names and avatars for leaderboards                                                    |
| `#lib/discord/polyfills/`          | REST calls discord.js lacks, one file per feature                                                              |
| `#lib/discord/reply.js`            | `replyEphemeral`: answer only the member, by reply or follow-up                                                |
| `#lib/discord/reported-message.js` | a message quoted elsewhere (message-quote, starboard): `reportedMessage`, `repliedTo`, `sendWithMediaFallback` |

### images

`#lib/images/` — canvas images: cards, tables, confetti, previews, and their fonts and pictures in `assets/`.

| Import                            | What it gives                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `#lib/images/avatars.js`          | `firstAvatars`: the first few members' avatars a picture draws, null for the others |
| `#lib/images/celebration-card.js` | the festive card of birthday and seniority, confetti included                       |
| `#lib/images/confetti-3d.js`      | animated 3D confetti over a card                                                    |
| `#lib/images/imaging.js`          | canvas basics: fonts, palette, avatars, portraits, centred text                     |
| `#lib/images/post-card.js`        | `postCard` (image, text if refused), `celebrationMessage`                           |
| `#lib/images/preview.js`          | sample images for `pnpm render-preview`                                             |
| `#lib/images/stat-card.js`        | stat cards: panels, trends, fitted text                                             |
| `#lib/images/table.js`            | leaderboard tables drawn on a canvas                                                |

### text

`#lib/text/` — strings: truncation, Markdown and hidden text, numbers, translations, emoji shortcodes.

| Import                          | What it gives                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `#lib/text/emoji-shortcodes.js` | `:name:` shortcodes to emojis                                                                                  |
| `#lib/text/format.js`           | numbers and previews: `formatInteger`, `formatPercentage`, `preview`, `describeLines`, `COMPONENTS_TEXT_LIMIT` |
| `#lib/text/hidden-text.js`      | `stripHiddenText`: drop code and spoilers before reading links                                                 |
| `#lib/text/i18n.js`             | `createT`, `TFunction`                                                                                         |
| `#lib/text/markdown.js`         | `truncate`, `quoteEachLine` (Markdown quote), `stripLineMarkup` (headings, small text, quotes)                 |

### time

`#lib/time/` — days, durations, deadlines.

| Import                  | What it gives                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `#lib/time/calendar.js` | guild-local days and times: `localTime`, `dayKey`, `dueDay`, `upcoming`, `formatDate`, `addDays`, `anniversaryYears` |
| `#lib/time/deadline.js` | `withDeadline`: wait for a promise at most so long                                                                   |
| `#lib/time/duration.js` | `parseDuration`, `formatDuration`                                                                                    |

### runtime

`#lib/runtime/` — the process around the code: database, logs, environment, queues, caches, concurrency.

| Import                           | What it gives                                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `#lib/runtime/concurrency.js`    | `eachLimited`: run a task on each item, a few at once                                                                  |
| `#lib/runtime/database.js`       | the Prisma client (default export `prisma`) and the `Prisma` namespace                                                 |
| `#lib/runtime/env.js`            | the environment variables, the only reader of `process.env` in `src/`: `checkEnvironment` at start, `isDevMode`…       |
| `#lib/runtime/guild-loop.js`     | `forEachGuild`, `presentGuilds`: a task over a list of guilds (a module's activated ones), skipping those the bot left |
| `#lib/runtime/http.js`           | `fetchWithRetry` (429 and 5xx retried after `Retry-After`), `retryAfterMs`, `USER_AGENT`, `isRecord` for other sites   |
| `#lib/runtime/keyed-queue.js`    | `KeyedQueue`: run tasks one at a time per key                                                                          |
| `#lib/runtime/log-throttle.js`   | `LogThrottle`: the same warning once, then at debug level                                                              |
| `#lib/runtime/logger.js`         | `loggerMaker(name)`, the shared pino logger                                                                            |
| `#lib/runtime/revision-cache.js` | `RevisionCache`, `RevisionCounter`: caches invalidated by key                                                          |

### Root

| Import            | What it gives                                                 |
| ----------------- | ------------------------------------------------------------- |
| `#lib/testing.js` | test fakes: guilds, channels, messages, config, silenced logs |

## Commits

Pull requests are merged by rebase, and every commit subject becomes a line of the release's changelog: `cliff.toml` groups them by type: `feat` → Nouveautés, `fix` → Corrections, `perf` → Performances, `refactor` → Refactorisation, `docs` → Documentation, `test` → Tests, `build`, `ci` and `chore(ci)` → Build et CI, any other `chore` and `style` → Maintenance, `revert:` and the « Revert "…" » title of GitHub's button → Retours en arrière. Two exceptions come first: the `deps` scope goes to Dépendances and a breaking change (`!`, `BREAKING CHANGE`) to Changements incompatibles, whatever the type. Shape the history a branch ends with for that reader; how you get there is up to you.

- One commit per change that can be read or reverted on its own. A behaviour fix gets its own `fix(<scope>)` commit, even inside a refactor branch, so that it shows under Corrections.
- The subject, in French, says what changes, never the work step: no « suites de la revue », « corrections diverses », « wip ». commitlint refuses those (`lint/commit-subject.js`), locally and on every pull request.
- Rework asked in review goes into the commits it changes before the merge, not into commits of its own.
- Each pull request gets a CI report comment, updated on every push, that previews its changelog lines (from a fork, the preview is in the CI run's summary instead): read it as the release's reader will.

## Environment

Copy `.env.example` to `.env`. The bot checks it before connecting to anything and refuses to start, naming them, when required variables are unset or empty (`checkEnvironment` in `src/lib/runtime/env.ts`, the only file of `src/` that reads `process.env`: `node/no-process-env` in `.oxlintrc.json`):

- `DISCORD_TOKEN` — bot token from Discord Developer Portal
- `DATABASE_URL` — PostgreSQL connection string (default matches `compose.yaml`)
- `LOG_LEVEL` — optional log level (`fatal`/`error`/`warn`/`info`/`debug`/`trace`/`silent`, default `debug` in development, `info` otherwise); invalid values fall back to that default. Logs are pretty-printed in development and JSON otherwise
- `UPTIME_KUMA_PUSH_URL` — optional push URL of an Uptime Kuma monitor (secret); unset, the bot runs without monitoring (see `src/core/monitoring/`)
