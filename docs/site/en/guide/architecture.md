# Architecture

This page explains how OmniBot works under the hood. Understanding this will help you create better modules and debug issues.

## Boot Sequence

When the bot starts (`src/index.ts`), it follows this sequence:

```
1. Database health check
   └─ prisma.$queryRaw`SELECT 1`
   └─ exits with error if DB is unavailable

2. i18n initialization
   └─ initI18n() — initializes the i18next engine with fallback locale support
   └─ loadModuleI18n("core") — loads core translation files (en.json, fr.json)

3. Module discovery
   └─ loadModules("./modules")
   └─ scans each subdirectory in src/modules/
   └─ imports the *.module.ts file
   └─ skips devOnly modules in production

4. Intent aggregation
   └─ fetchApplicationFlags() — reads the privileged intents granted to the application
   └─ skips (with a warning) every module needing a privileged intent that is not granted
   └─ collects GatewayIntentBits from the remaining modules
   └─ creates the Discord Client with the union of all intents and partials

5. ClientReady handler (async)
   ├─ startHeartbeat() — health every 30 s to the Docker healthcheck file
   │   (production) and to Uptime Kuma (when UPTIME_KUMA_PUSH_URL is set),
   │   see src/core/monitoring/
   ├─ For each module:
   │   ├─ module.onLoad(client, registry)
   │   └─ loadModuleEvents(client, module)
   ├─ registerCoreDeclarations(coreModule.registry)
   ├─ syncCommands(client, modules)
   │   ├─ Dev mode: bulk PUT on DEV_GUILD_ID
   │   └─ Prod mode: version-gated guild commands + global core commands
   └─ loadGlobalEvents(client)

6. Login
   ├─ clearHealthFile() — drops a health file left by a crash
   └─ client.login(token)

7. Shutdown handlers
   └─ SIGTERM / SIGINT → stop the heartbeat + clearHealthFile()
      + client.destroy() + prisma.$disconnect()
```

## Core Layout

The core (`src/core/`) is organised by feature, each feature laid out like a module (see [Creating a Module](./creating-a-module)): entry points in `commands/`, `interactions/` and `listeners/`, the services other code reaches it through in `services/` as `*.service.ts`, its Prisma models in a `*.prisma` file at its root, and the rest of its code at its root too, such as the `messages.ts` that lays out its panels. Unlike a module's, that code is not always pure: `config/config-edit.ts` saves values through the config service, `guild-modules/module-installer.ts` installs and uninstalls a module on a server. What several features share stays at the root of the core. Two exceptions sit in `boot/`, which the other features read: `command-loader.ts` registers commands with Discord both at startup and for one server at run time, when `guild-modules/module-installer.ts` installs or uninstalls a module or the bot joins a server; and `intent-guard.ts` names the Developer Portal's settings, which the `/modules` panel shows when a module lacks an intent.

```
src/core/
├── core.module.ts, core.config.ts   # the core module and its config schema
├── core-declarations.ts             # what the core registers: commands, buttons, listeners
├── runtime.ts                       # loaded modules and the client, shared at runtime
├── error-message.ts                 # which message a failed Discord call shows
├── core-t.ts                        # the core's translations for a guild, ephemeral replies
├── i18n/                            # the core's strings (and the modules' names)
├── boot/                            # startup: module discovery, intents, commands, listeners, tasks
├── dispatch/                        # the interactionCreate listener and its routing, gates and access
├── guild-modules/                   # /modules: activation (modules.prisma), installation, panel and buttons
├── config/                          # /config: storage (config.prisma), the panel, values/ editors
├── privacy/                         # /privacy: deleting a member's data
├── pings/                           # /pings: mention preferences (mentions.prisma)
├── onboarding/                      # what happens when the bot joins a server, the welcome message
└── monitoring/                      # health file, heartbeat, Uptime Kuma
```

A module reaches the core only through the services the core exposes to it, named one by one in `.oxlintrc.json`: `#core/config/services/config.service.js`, `#core/guild-modules/services/module.service.js` and `#core/pings/services/mention.service.js`. The lint refuses any other `#core/…` import from a module, other services of the core included: exposing one to modules means adding it to that list.

## Module Auto-Discovery

Modules are **not registered manually**. The loader (`src/core/boot/module-loader.ts`) discovers them automatically:

1. Lists all subdirectories in `src/modules/`
2. For each directory, finds a file matching `*.module.ts` (or `*.module.js`)
3. Dynamically imports the module
4. Validates that it has `type: DeclarationType.Module`
5. Returns a `Module` object with its `Registry`

This means adding a new module is as simple as creating a folder with a `*.module.ts` file. No configuration file to edit, no imports to add.

## Registry & Declared Pattern

Each module has its own **Registry** instance (`src/lib/module/registry.ts`) that collects three kinds of artifacts:

- `commands: Declared<Command>[]`
- `listeners: Declared<EventListener>[]`
- `interactionHandlers: Declared<InteractionHandler>[]`

The `register()` method uses a discriminated union — it checks `handler.type` (from the `DeclarationType` enum) and pushes into the correct array.

Every dynamically imported file (command, listener, interaction) is wrapped with a `declare*()` function that tags it with its `DeclarationType`. This allows the loaders to identify what kind of artifact they're dealing with without naming conventions or configuration.

```typescript
// The declared pattern
export enum DeclarationType {
  Module = "module",
  Command = "command",
  Listener = "listener",
  Interaction = "interaction",
  Service = "service",
}
```

## Centralized Interaction Dispatch

A single `interactionCreate` listener (`src/core/dispatch/listeners/interaction-create.listener.ts`) handles all user interactions. It only routes each interaction by type to its handler in `src/core/dispatch/` (`commands.ts`, `autocomplete.ts`, `components.ts`), which chain the shared steps: `routing.ts` (find the target), `gates.ts` (module activation), `access.ts` (who may use it), and answer through `replyEphemeral` (`src/lib/discord/reply.ts`, ephemeral answers).

```
interactionCreate
├─ isChatInputCommand() or isContextMenuCommand()
│   ├─ find command by name and type across all modules
│   ├─ check module activation state (DB)
│   ├─ if requiresAdmin → check Administrator permission
│   ├─ load config (ConfigProvider)
│   └─ execute(interaction, config)
├─ isAutocomplete()
│   ├─ find command
│   ├─ if requiresAdmin and not an admin → empty suggestions
│   ├─ check activation
│   └─ complete(interaction, config)
├─ isMessageComponent() or isModalSubmit()
│   ├─ split customId on ":" → prefix + args
│   ├─ find handler by prefix (none → ephemeral "no longer available" reply)
│   ├─ check module activation
│   ├─ run type guard (check())
│   ├─ check access ("admin", "everyone" or { permissions })
│   └─ execute(interaction, args, config)
```

This centralised approach means:

- **Permissions** are checked in one place (`requiresAdmin` on a command, the required `access` field on `InteractionHandler`)
- **Module activation** is verified automatically
- **Config injection** happens transparently

## Command Propagation

### Development Mode

When `NODE_ENV=development`, all commands (core + enabled modules) are registered in a **single PUT** on `DEV_GUILD_ID`. This is **instant** — no propagation delay. Every bot restart re-syncs all commands.

### Production Mode

- **Core commands** (`/modules`, `/config`): registered **globally** (~1 hour propagation).
- **Module commands**: registered **per guild**. To avoid re-registering on every startup, the system uses **version gating**: it compares the module's declared version with the `activatedVersion` stored in the database. Commands are only re-registered on guilds where the version differs.

## Config System Overview

The configuration system has several layers:

1. **Schema declaration** — Modules declare typed schemas in `defineModule({ config: {...} })`
2. **Storage** — All configs are stored as a single JSON blob per guild in the `GuildConfiguration` table
3. **Cache** — `ConfigService` holds an in-memory cache (`configCache`) to avoid DB reads on every interaction
4. **Deserialization** — Entity IDs (user, role, channel) are stored as strings and resolved to Discord objects at read time
5. **Localization** — Field names and descriptions are resolved from the module's i18n files (falling back to English defaults in the TypeScript schema)
6. **Admin UI** — `/config <module>` renders an interactive panel with per-field edit controls

## Service Layer

Unlike modules, **services are not auto-discovered**. A service is a class whose instance is declared with `declareService()` and exported by default (see [Services](./services)). You import that instance directly where needed:

```typescript
import threadCreatorService from "#modules/thread-creator/services/thread-creator.service.js";
```

This keeps the service layer simple: no container, no dependency injection.

## Listener Auto-Activation

When a module listener is registered, the loader wraps it with logic that:

1. Extracts the `guildId` from the event arguments
2. Looks up the module's activation state in the database
3. If disabled → silently returns (no-op)
4. If enabled → fetches the config and calls `execute()` with the config as the last argument

For events that can occur outside a guild (e.g., DMs), the listener must handle activation checks manually — there's no guild context to look up.

## Shared Helpers (`#lib`)

`src/lib/` holds the helpers modules and the core share, imported as `#lib/…`. They carry no feature of their own, so they are grouped by theme, not by feature:

| Folder            | What it holds                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `#lib/module/`    | what a module declares itself with: `defineModule`, `declareCommand`, config types, the `Registry`      |
| `#lib/discord/`   | Discord errors, silenced mentions, whole-guild member fetches, messages, permissions, REST `polyfills/` |
| `#lib/images/`    | canvas basics, stat cards, tables, celebration cards and confetti, render previews, fonts in `assets/`  |
| `#lib/text/`      | truncation, number formats, translations, emoji shortcodes                                              |
| `#lib/time/`      | guild-local calendar, durations, deadlines                                                              |
| `#lib/runtime/`   | the Prisma client, the logger, environment, per-key queues, caches, guild loops                         |
| `#lib/testing.js` | test fakes, at the root                                                                                 |

Two lint rules (`no-restricted-imports` in `.oxlintrc.json`) keep the layers apart: `src/lib/` imports neither the core nor a module, and a module does not import `#lib/module/registry.js` or `#lib/module/declared.js`, the declaration machinery the core reads (its tests may, to fake a registry). Every file of `src/lib/` has a line in the Shared helpers table of `AGENTS.md`, checked by a test.
