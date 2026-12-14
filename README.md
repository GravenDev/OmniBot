<h3 align="center">
  <img src="https://avatars.githubusercontent.com/u/78621926?s=200&v=4" width="75"><br/>
  Graven - Développement<br/>
  This project is under the <a href="LICENSE">GNU GPL v3 or later</a> license<br/><br/>
</h3>

# <p align="center">`OmniBot`</p>

The projects of the <code>GravenDev</code> organisation are used by the Discord server <code>discord.gg/graven</code>, by its moderators and members alike.
Most contributors are part of the staff, but members are welcome to contribute too.

<p align="center">
  <a href="https://github.com/GravenDev/OmniBot/actions/workflows/ci.yml?query=branch%3Amaster"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/GravenDev/OmniBot/ci.yml?branch=master&label=CI&style=for-the-badge"></a>
  <a href="https://sonarcloud.io/summary/new_code?id=GravenDev_OmniBot"><img alt="SonarCloud quality gate" src="https://img.shields.io/sonar/quality_gate/GravenDev_OmniBot?server=https%3A%2F%2Fsonarcloud.io&style=for-the-badge"></a>
  <a href="https://sonarcloud.io/component_measures?id=GravenDev_OmniBot&metric=coverage"><img alt="Coverage" src="https://img.shields.io/sonar/coverage/GravenDev_OmniBot?server=https%3A%2F%2Fsonarcloud.io&style=for-the-badge"></a>
  <a href="https://dashboard.stryker-mutator.io/reports/github.com/GravenDev/OmniBot/master"><img alt="Mutation score" src="https://img.shields.io/endpoint?style=for-the-badge&url=https%3A%2F%2Fbadge-api.stryker-mutator.io%2Fgithub.com%2FGravenDev%2FOmniBot%2Fmaster"></a>
  <a href="https://github.com/GravenDev/OmniBot/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/GravenDev/OmniBot?style=for-the-badge"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-GPL--3.0--or--later-blue?style=for-the-badge"></a>
</p>

---

## What is OmniBot?

OmniBot is a **modular** Discord bot: each feature is a self-contained **module**
that is auto-discovered at startup and can be installed/uninstalled **per Discord
server** via `/modules`. Modules declare their own slash commands, event
listeners, interaction handlers and a typed configuration schema (edited live
with `/config <module>`) — the core wires everything together, so adding a
feature never means touching the bootstrap.

## Tech stack

| Area        | Choice                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language    | TypeScript (ESM, `NodeNext`), Node.js 26                                                                                                                                    |
| Discord     | [discord.js](https://discord.js.org/) v14                                                                                                                                   |
| Database    | PostgreSQL 17 via [Prisma](https://www.prisma.io/) (multi-file schema)                                                                                                      |
| Package mgr | [pnpm](https://pnpm.io/)                                                                                                                                                    |
| Toolchain   | [mise](https://mise.jdx.dev/) (tool versions), [oxlint](https://oxc.rs/) + oxfmt (lint/format), [lefthook](https://lefthook.dev/) (git hooks), commitlint (commit messages) |
| Tests       | [Vitest](https://vitest.dev/)                                                                                                                                               |
| Logging     | [pino](https://getpino.io/)                                                                                                                                                 |
| Dev runner  | [pitchfork](https://github.com/jdx/pitchfork) (one-command stack)                                                                                                           |

## Getting started

### Prerequisites

- [mise](https://mise.jdx.dev/) — pins Node.js, pnpm, pitchfork, gh and git-cliff (`mise install`).
  Without mise, install Node.js 26 and pnpm manually (versions are in `.mise.toml`).
- Docker (for the PostgreSQL container).
- A Discord bot token — from the [Discord Developer Portal](https://discord.com/developers/applications).

### Setup

```bash
mise install            # installs the tools pinned in .mise.toml
pnpm install            # installs dependencies and git hooks (lefthook)
cp .env.example .env    # then fill in the values (see Environment below)
```

### Run

One command brings up PostgreSQL and the bot (daemons defined in `pitchfork.toml`):

```bash
pitchfork start bot     # starts the db daemon, waits until it is ready, then runs the bot
pitchfork logs bot      # tail logs   ·   pitchfork stop bot db   # stop everything
```

Prefer to run things yourself?

```bash
docker compose up -d    # PostgreSQL 17
pnpm prisma:migrate     # apply migrations (first run)
pnpm dev                # run the bot with tsx
```

### Environment

Copy `.env.example` to `.env`:

- `DISCORD_TOKEN` — bot token from the Discord Developer Portal.
- `DATABASE_URL` — PostgreSQL connection string (default matches `compose.yaml`).
- `DEV_GUILD_ID` — **dev only**: guild where the core commands, and those of the
  modules enabled there, are registered instantly (global commands take ~1h to
  propagate). Required by `pnpm dev`.
- `LOG_LEVEL` — optional: `fatal`, `error`, `warn`, `info`, `debug`, `trace` or
  `silent` (default `debug` in development, `info` otherwise). Logs are
  pretty-printed in development and JSON otherwise.
- `UPTIME_KUMA_PUSH_URL` — optional: push URL of an Uptime Kuma monitor (see
  [Monitoring](#monitoring)). Unset, the bot runs without monitoring.

## Deployment

`compose.prod.yaml` deploys the images published to GHCR on each `v*` tag. It
builds nothing, so a host needs Docker, that file and the environment variables
— no source checkout, no compiler.

Production runs it as a Portainer stack pointing at this repository, so the
compose file in use is always the one on `master` rather than a copy that drifts
from it. Two of its settings matter: **Re-pull image**, without which a redeploy
reuses the image already cached under `latest`, and the stack environment
variables, which take the place of an env file. Cutting a release then deploys
itself — the `deploy` job calls the stack webhook once the images are published.

`latest` only ever moves to a non-prerelease tag, so cutting a `-rc` publishes
it without deploying it, and the `deploy` job skips those tags for the same
reason.

PostgreSQL comes from Docker Hub, which limits pulls per IP address. Pinned by
digest, it is only pulled when missing from the host; registering a Docker Hub
account (a read-only access token) in Portainer's Registries ties the limit to
that account instead of the host's IP.

To run the stack by hand instead:

```bash
cp .env.prod.example .env.prod   # then fill in the values
docker compose --env-file .env.prod -f compose.prod.yaml pull
docker compose --env-file .env.prod -f compose.prod.yaml up -d
docker compose --env-file .env.prod -f compose.prod.yaml logs -f bot
```

Updating is then the same two commands: `pull`, then `up -d` — compose recreates
only what changed.

The containers log to the host's journal (`journald` driver), so the logs
survive a deploy, which recreates the bot's container: with Docker's default
`json-file` driver, they would be deleted with it. The host must run
systemd-journald. `docker compose logs` keeps working, and the journal reads
further back, across deploys:

```bash
journalctl CONTAINER_NAME=omnibot-bot-1 --since "2 days ago"   # one container
journalctl -t omnibot-bot-1 -f                                 # follow it
```

`omnibot-bot-1` is the name compose gives the bot's container; a Portainer
stack may name it after the stack instead — `docker ps` shows the real name.
On Ubuntu, the journal is kept on disk (`/var/log/journal`), so the logs also
survive a reboot of the host.

How long they are kept is the journal's setting (`SystemMaxUse`,
`MaxRetentionSec` in `/etc/systemd/journald.conf`), not the stack's.

The images come from the multi-stage `Dockerfile` (Node 26 on Alpine, non-root
user, `tini` as PID 1), built by CI on every pull request and published on tag.

Variables to provide — in the Portainer stack configuration, or in `.env.prod`
when running the stack by hand:

- `DISCORD_TOKEN` — bot token from the Discord Developer Portal.
- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` — database credentials.
  `DATABASE_URL` is assembled from them by the compose file; PostgreSQL sits on
  an internal network and publishes no port.
- `LOG_LEVEL` — optional, `info` by default.
- `UPTIME_KUMA_PUSH_URL` — optional, see [Monitoring](#monitoring).

All but `LOG_LEVEL` and `UPTIME_KUMA_PUSH_URL` are required and have no default.

What the stack does:

- **`migrate`** — a one-shot container that runs `prisma migrate deploy` before
  the bot starts (`depends_on: service_completed_successfully`). The bot image
  itself ships no Prisma CLI, and two bot instances can never race on the
  migration history.
- **`bot`** — read-only root filesystem, all capabilities dropped, restarted by
  Docker (`restart: unless-stopped`). Its **healthcheck** comes from the image:
  the bot exposes no HTTP or TCP endpoint, so it touches `/tmp/omnibot-health`
  on each heartbeat that finds it up, and removes it otherwise (see
  [Monitoring](#monitoring)). The container is healthy while the file is less
  than 2 minutes old: a bot that is down, or stuck, turns `unhealthy` after
  three checks. Docker does not restart an unhealthy container by itself; the
  status shows in `docker ps` and Portainer. `tini` forwards `SIGTERM`, which
  the bot handles by closing the Discord client and the Prisma pool.

### Monitoring

Every 30 s once connected to Discord, the bot checks its health and reports it
to Docker's healthcheck (see above, production only) and, when configured, to
Uptime Kuma.

The bot can push its health to an [Uptime Kuma](https://github.com/louislam/uptime-kuma)
**Push** monitor: create the monitor, copy its push URL into
`UPTIME_KUMA_PUSH_URL`, and the bot calls it every 30 s once connected to
Discord. Without the variable, the bot runs without monitoring; an invalid
URL is reported once at startup, in the list of variables, and the bot then
runs without it too.

- **up** — every gateway shard is ready and the database answers within 5 s;
  the gateway latency is sent as the ping.
- **down**, with the reason as the message — a gateway shard is not ready
  (`Discord gateway <status>`: `Connecting`, `Resuming` or `Identifying` while
  it reconnects, `WaitingForGuilds` for up to 15 s after a new session,
  `Disconnected` when Discord closed the connection for good, an invalid token
  for instance), or the database does not answer within 5 s
  (`Database unreachable`).
- **no heartbeat** — the process is stopped, stuck or cannot reach Uptime
  Kuma; the monitor turns down after its heartbeat interval.

Down is reported only once two checks in a row fail, 30 s apart, so a gateway
resume of a few seconds does not page anyone: an outage shows after 30 to 60 s.
Set the monitor's heartbeat interval above 30 s (60 s is Uptime Kuma's
default).
The URL holds the monitor's token: keep it in the stack's secret variables, the
bot never logs it. A deploy restarts the bot without reporting down: the first
heartbeat follows the connection to Discord.

Building the image alone:

```bash
docker build -t omnibot .
```

### Releases

`pnpm release` numbers the next release from the commits on `origin/master`
since the last one: minor when a `feat` touches more than the tooling (the
scopes of `TOOLING_SCOPES` in `scripts/release-notes.ts`: `scripts`, `ci`,
`release`…), patch otherwise, and minor again for a breaking change while the
version is 0.x. It prints the changelog and why, then on a yes creates the
annotated tag signed with your git signing key. Pushing it
(`git push origin <tag>`) publishes and deploys it, so the script leaves that
to you. `--as v1.2.3-rc.1` tags another version, `--ref` another commit.

Each release also gets a code name, a noun and an adjective agreeing with it,
drawn from the version (« Tif favori » for v0.33.1) and never one an earlier
tag holds; at the prompt, `r` draws another and `e` takes one you type. It goes
in the tag's message, `v0.33.1 — Tif favori`, so `git tag -l 'v*' -n1` lists
them all. The words, in `scripts/release-names/`, come from
[Lexique 3](http://www.lexique.org) (CC BY-SA 4.0), those books use neither
too often nor too rarely; `node scripts/release-words.ts <Lexique383.tsv>`
writes them again, leaving out the words of `excluded.txt` (origins,
religions, insults).

Once the images of a tag are published, CI creates its GitHub Release
(`release-notes` and `release` jobs of `ci.yml`). The notes hold, in order:

1. **Quoi de neuf** — a summary for server admins and members, in French then
   English (folded), written by an AI model from the technical changelog and
   the explaining paragraph of each feature, fix and performance commit (the
   first prose paragraph of its body, trailers left out, cut at 500 characters),
   through any OpenAI-compatible Chat Completions API (OpenAI, Mistral, Groq,
   OpenRouter, Ollama, Anthropic…). It needs the `AI_API_KEY` secret of the
   `release` environment (deployment rule: tags `v*`) and the `AI_MODEL`
   repository variable, which has no default (for instance
   `gpt-5.6-luna`; pick a current, inexpensive model). `AI_BASE_URL` points
   to another provider than OpenAI (default `https://api.openai.com/v1`).
   Without the key or the model, or when the call fails, the answer is not
   valid JSON or names a command the changelog does not, the release goes out
   without it. Each call is capped at 8000 output tokens.
2. **Sécurité** — the known vulnerabilities of the dependencies, transitive
   ones included, that the version fixes: [osv-scanner](https://google.github.io/osv-scanner/)
   (version pinned in `.mise.toml`) scans `pnpm-lock.yaml` at the previous tag
   and at the tag, and an advisory found before and gone after is listed with
   the package, its versions before and after, and its GHSA, CVE or `MAL-`
   ids. Those in what the images ship are also given to the summary;
   development tooling is marked as such. An advisory the version brings in is
   never printed, the repository being public. Computed when the release is
   made, never in a commit, so a fix is not announced before the release that
   ships it. Without fixed advisories, or when osv-scanner fails, there is no
   section.
3. **Images Docker** — `ghcr.io/gravendev/omnibot` and `omnibot-migrator` at the
   version's tag, pinned by digest.
4. **Montées de version majeures** — the direct dependencies of the workspace
   packages (resolved versions read from `pnpm-lock.yaml`, catalog included),
   the Node.js of `.mise.toml` and the PostgreSQL of `compose.prod.yaml` that
   moved to a higher major version since the previous tag; development tooling
   is marked as such, and a 0.x → 0.y bump is left out.
5. **Changelog technique** — the commits since the previous release, grouped
   by conventional-commit type by [git-cliff](https://git-cliff.org)
   (`cliff.toml`, version pinned in `.mise.toml`), the dependency updates
   folded in a `<details>` block. A release counts from the previous release,
   a prerelease from the previous tag of any kind.

A tag with a `-` gets a prerelease. Re-running the workflow on a tag replaces
the notes of its release; nothing ever creates or moves a tag (`gh release
create --verify-tag`).

To preview the notes of a tag locally (`mise install` provides git-cliff and
osv-scanner):

```bash
node scripts/release-notes.ts --tag v0.22.0 --no-ai
```

## Project layout

```
src/
├── core/      # framework: module loader, /config & /modules, command/event/interaction loaders
├── modules/   # one folder per feature module (commands/, listeners/, services/, *.config.ts, *.module.ts)
├── lib/       # shared helpers by theme: module/, discord/, images/, text/, time/, runtime/
├── prisma/    # generator + datasource (dbinfo.prisma) and migrations; models live in each module
└── utils/     # colors
```

Each module is a plugin: drop a folder under `src/modules/` and it is discovered
automatically — **no registration anywhere else**.

## Common commands

```bash
pnpm dev                 # run with tsx
pnpm build               # prisma:generate + tsc → dist/
pnpm test                # run the full test suite (unit + integration)
pnpm test:unit           # unit tests only (also test:integration)
pnpm mutation            # mutation testing with Stryker (reports/mutation/mutation.html)
pnpm format              # oxfmt + oxlint --fix
pnpm new-module          # scaffold a module
pnpm render-preview <file.preview.ts> [--before <ref>]   # draw sample images, before and after a change
pnpm prisma:generate     # generate the Prisma client (needed before build)
pnpm prisma:migrate      # create & apply a migration
pnpm prisma:studio       # open Prisma Studio
pnpm --filter omnibot-docs dev   # preview the documentation site
```

## Contributing

Contributions are welcome — staff and members alike.

- **Start with the developer guide in [`docs/site/`](docs/site/README.md)**, in
  English and French: how to create a module, slash commands, listeners,
  interactions, services, images, the Prisma schema. The user-facing behaviour
  is in [`docs/functional.md`](docs/functional.md).
- **Conventional Commits** are enforced (commitlint, via a lefthook `commit-msg`
  hook and on every PR). Each subject becomes a line of the release's
  changelog: it says what changes, not « wip » or « suites de la revue » (see
  the « Commits » section of [`AGENTS.md`](AGENTS.md)). A lefthook `pre-commit` hook runs oxfmt + oxlint on staged files —
  `pnpm install` sets the hooks up for you.
- **Before opening a PR**, make sure `pnpm build`, `pnpm test`, `pnpm exec oxlint
  --deny-warnings` and `pnpm exec oxfmt --check` all pass (CI runs the same).
- **Mutation testing** runs weekly (`.github/workflows/mutation.yml`), not on
  pull requests and never as a gate: Stryker alters the shared helpers of
  `src/lib/` (minus the canvas drawing, the logger, the Prisma client and the
  test fakes), the commit subject rule and the dev scripts one operator at a
  time and checks that a unit test fails. The score and the surviving mutants
  are on the
  [Stryker Dashboard](https://dashboard.stryker-mutator.io/reports/github.com/GravenDev/OmniBot/master),
  and the HTML report is kept two weeks as an artifact of the run. Locally,
  `pnpm mutation` (it takes a while the first time, then only re-tests what
  changed).
- **Agent instructions** live in [`AGENTS.md`](AGENTS.md), which coding agents
  read on their own — a concise orientation that is handy for humans too.
- **Known tech-debt and follow-ups** are tracked in [`AUDIT.md`](AUDIT.md).

## License

<!-- Logo copied from https://www.gnu.org/graphics/gplv3-or-later.png, so that it shows even when gnu.org does not answer. -->

<a href="LICENSE"><img src=".github/assets/gplv3-or-later.png" alt="GNU GPL v3 or later"></a>

OmniBot is free software: you can redistribute it and/or modify it under the
terms of the [GNU General Public License](https://www.gnu.org/licenses/gpl-3.0.html)
as published by the Free Software Foundation, either version 3 of the License,
or (at your option) any later version (`GPL-3.0-or-later`). The full text is in
[`LICENSE`](LICENSE).
