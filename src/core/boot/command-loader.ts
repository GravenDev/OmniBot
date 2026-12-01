import { type Client, type Guild, REST, Routes } from "discord.js";
import { compareVersions } from "#core/boot/version-parser.js";
import coreModule from "#core/core.module.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import type { Module } from "#lib/module/module.js";
import type { Version } from "#lib/module/version.js";
import { devGuildId, isDevMode } from "#lib/runtime/env.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("commands");

/**
 * Single bulk PUT shared by the dev/prod registration paths, so they cannot
 * diverge (client construction, error handling, logging).
 */
async function registerCommands(
  client: Client,
  route: `/${string}`,
  body: { name: string }[],
  scope: string
): Promise<void> {
  const rest = new REST().setToken(client.token!);
  try {
    await rest.put(route, { body });
    body.forEach((command) => {
      logger.info(`\tRegistering command | name = ${command.name}`);
    });
    logger.info(
      `Successfully loaded commands | scope = ${scope} | count = ${body.length}`
    );
  } catch (error) {
    logger.error(
      { err: error },
      `Failed to load commands | scope = ${scope} | count = ${body.length}`
    );
  }
}

/**
 * Registers the core commands globally (production). Global commands can take
 * up to ~1h to propagate; for fast iteration in development use
 * {@link loadDevGuildCommands} instead.
 *
 * @param client The Discord client instance used to register the commands.
 */
export async function loadGlobalCommands(client: Client<true>) {
  logger.info("Loading global commands");

  const coreCommands = coreModule.registry.commands.map((command) =>
    command.data.toJSON()
  );

  await registerCommands(
    client,
    Routes.applicationCommands(client.user!.id),
    coreCommands,
    "global"
  );
}

/**
 * Registers commands on the dev guild in a single bulk overwrite: the core
 * commands plus the commands of every module enabled on that guild.
 *
 * Guild commands propagate instantly, which makes iteration fast. A single PUT
 * is used (rather than a global PUT for core + per-module POSTs) because mixing
 * a destructive bulk PUT with additive POSTs on the same guild scope would let
 * the PUT wipe the POSTed module commands.
 */
export async function loadDevGuildCommands(
  client: Client<true>,
  modules: Module[]
) {
  const guildId = devGuildId();
  if (!guildId) {
    logger.error(
      "DEV_GUILD_ID is required in development mode to register commands"
    );
    return;
  }

  const commands = coreModule.registry.commands.map((command) =>
    command.data.toJSON()
  );

  // One round of parallel state lookups instead of N sequential queries.
  const states = await Promise.all(
    modules.map(async (module) => {
      if (module.registry.commands.length === 0) return null;
      const state = await moduleService.getModuleStateFromGuildIdIn(
        module.id,
        guildId
      );
      return { module, activated: state.activated };
    })
  );

  for (const entry of states) {
    if (!entry) continue;
    if (!entry.activated) {
      logger.info(
        `Skipping commands for disabled module on dev guild | module = ${entry.module.id}`
      );
      continue;
    }

    commands.push(
      ...entry.module.registry.commands.map((command) => command.data.toJSON())
    );
  }

  await registerCommands(
    client,
    Routes.applicationGuildCommands(client.user!.id, guildId),
    commands,
    `dev-guild:${guildId}`
  );
}

export async function installModuleCommandsIn(
  client: Client<true>,
  module: Module,
  guild: Guild
) {
  logger.info(
    `Installing module commands for "${module.id}" in guild "${guild.id}"`
  );

  const commands = module.registry.commands.map((command) =>
    command.data.toJSON()
  );

  const rest = new REST().setToken(client.token);

  try {
    const createPromises = commands.map((command) => {
      logger.info(`\tCreating command | name = ${command.name}`);

      return rest.post(
        Routes.applicationGuildCommands(client.user.id, guild.id),
        {
          body: command,
        }
      );
    });

    await Promise.all(createPromises);

    logger.info(
      `Successfully loaded commands for module "${module.id}" in guild "${guild.id}" | count = ${commands.length}`
    );
  } catch (error) {
    logger.error(
      { err: error },
      `Failed to load commands for module "${module.id}" in guild "${guild.id}"`
    );
    // Rethrown on purpose: callers only flip the DB state on success, so a
    // failed registration retries instead of showing as installed.
    throw error;
  }
}

export async function uninstallModuleCommandsIn(
  _: Client,
  module: Module,
  guild: Guild
) {
  logger.info(
    `Uninstalling module commands for "${module.id}" in guild "${guild.id}"`
  );

  try {
    const commands = await guild.commands.fetch();

    const moduleCommands = [
      ...module.registry.commands.map((cmd) => cmd.data.name),
      ...(module.retiredCommands ?? []),
    ];
    const commandsToDelete = commands.filter((cmd) =>
      moduleCommands.includes(cmd.name)
    );

    const deletePromises = commandsToDelete.map((cmd) => {
      logger.info(`\tDeleting command | name = ${cmd.name}`);
      return guild.commands.delete(cmd.id);
    });

    await Promise.all(deletePromises);

    logger.info(
      `Successfully uninstalled commands for module "${module.id}" in guild "${guild.id}"`
    );
  } catch (error) {
    logger.error(
      { err: error },
      `Failed to uninstall commands for module "${module.id}" in guild "${guild.id}"`
    );
    // Same contract as install: the caller only flips the DB state on success.
    throw error;
  }
}

export async function updateModuleCommandsIn(
  client: Client<true>,
  module: Module,
  guild: Guild
) {
  logger.info(
    `Updating module commands for "${module.id}" in guild "${guild.id}"`
  );

  await uninstallModuleCommandsIn(client, module, guild);
  await installModuleCommandsIn(client, module, guild);
}

export async function checkCommandsForVersionChange(
  client: Client<true>,
  module: Module
) {
  logger.info(
    `Checking commands for version change in module "${module.id}" | current version = ${module.version}`
  );

  const guildInfos = await moduleService.getGuildsWhereVersionDoesNotMatch(
    module,
    module.version
  );

  if (guildInfos.length === 0) {
    logger.info(
      `No guilds found with version mismatch for module "${module.id}"`
    );
    return;
  }

  logger.info(
    `\tFound ${guildInfos.length} guilds with version mismatch for module "${module.id}"`
  );

  // A missing version ("" default after a disable, or legacy null) means
  // "older than anything": queue the guild instead of throwing. Any mismatch
  // resyncs — including downgrades, so a rollback never leaves guilds behind
  // forever on the newer command set.
  const guildsToFix = guildInfos.filter(
    (info) =>
      compareVersions(
        (info.currentVersion || "0.0.0") as Version,
        module.version
      ) !== 0
  );
  logger.info(
    `\tFound ${guildsToFix.length} guilds to update commands for module "${module.id}"`
  );

  // In sequence: every install's REST client ignores the others' rate limits.
  for (const info of guildsToFix) {
    let guild: Guild;
    try {
      guild = await client.guilds.fetch(info.guildId);
    } catch (err) {
      logger.warn(
        { err },
        `Guild unreachable, skipping command update | module = ${module.id} | guild = ${info.guildId}`
      );
      continue;
    }

    logger.info(
      `\tUpdating commands in guild "${guild.id}" for module "${module.id}"`
    );

    try {
      await updateModuleCommandsIn(client, module, guild);
    } catch (err) {
      // No version bump: the guild stays behind and retries on next boot.
      logger.error(
        { err },
        `Failed to update commands, will retry next boot | module = ${module.id} | guild = ${guild.id}`
      );
      continue;
    }
    try {
      await moduleService.updateModuleActivation(
        module.id,
        guild.id,
        module.version
      );
    } catch (err) {
      // The commands are already up to date: the next boot re-registers them
      // and retries the bump, without holding back the remaining guilds.
      logger.error(
        { err },
        `Failed to record the module version, will retry next boot | module = ${module.id} | guild = ${guild.id}`
      );
      continue;
    }
    logger.info(
      `\tSuccessfully updated commands in guild "${guild.id}" for module "${module.id}"`
    );
  }

  logger.info(
    `Finished checking commands for version change in module "${module.id}"`
  );
}

/**
 * Single boot-time entry point for command registration and module version
 * reconciliation. The two modes are intentionally asymmetric, and are grouped
 * here so the dev↔prod difference is legible in one place rather than scattered
 * across the boot sequence:
 *
 * - **Development**: one bulk registration on the dev guild (core + enabled
 *   modules) — guild commands propagate instantly. Commands are re-synced
 *   unconditionally on every boot, so there is no "version changed" gate to
 *   anchor a version bump to; `activatedVersion` is reconciled separately via
 *   {@link ModuleService.reconcileActivatedVersions} (purely cosmetic, for the
 *   `/modules` display).
 * - **Production**: per module, commands are re-registered only on a version
 *   change, and {@link checkCommandsForVersionChange} bumps `activatedVersion`
 *   itself — only after a successful registration, so a failed one retries next
 *   boot. A module that fails is skipped; core commands are then registered
 *   globally.
 */
export async function syncCommands(client: Client<true>, modules: Module[]) {
  if (isDevMode()) {
    await loadDevGuildCommands(client, modules);
    for (const module of modules) {
      await moduleService.reconcileActivatedVersions(module);
    }
    return;
  }

  // One module's failure (its database reads, say) must neither hold back the
  // others nor the core commands: its guilds keep their version and retry on
  // the next boot.
  for (const module of modules) {
    try {
      await checkCommandsForVersionChange(client, module);
    } catch (err) {
      logger.error(
        { err },
        `Failed to check commands for version change, will retry next boot | module = ${module.id}`
      );
    }
  }
  await loadGlobalCommands(client);
}
