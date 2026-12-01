import type { Client, Guild } from "discord.js";
import {
  installModuleCommandsIn,
  uninstallModuleCommandsIn,
} from "#core/boot/command-loader.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import { client } from "#core/runtime.js";
import type { Module } from "#lib/module/module.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("modules");

/**
 * Narrows the ambient client to a ready one. Command registration needs
 * `token` and `user`, which only exist once the client is ready; failing loudly
 * here beats sending a request with an undefined application id.
 */
function readyClient(): Client<true> {
  if (!client.isReady()) {
    throw new Error("Discord client is not ready yet");
  }
  return client;
}

export async function installModule(module: Module, guild: Guild) {
  // Check if the module is already installed
  const isInstalled = (await moduleService.getModuleStateIn(module.id, guild))
    .activated;

  if (isInstalled) {
    throw new Error(`Module ${module.id} is already installed in this guild.`);
  }

  // Hook first: if it throws, neither Discord nor the database has changed.
  await module.onInstall?.(readyClient(), guild, module.registry);

  // Install the commands
  await installModuleCommandsIn(readyClient(), module, guild);

  // Change the module state in the database
  await moduleService.enableModule(module.id, guild);
  logger.info(`Module enabled | module = ${module.id} | guildId = ${guild.id}`);
}

export async function uninstallModule(module: Module, guild: Guild) {
  const isInstalled = (await moduleService.getModuleStateIn(module.id, guild))
    .activated;

  if (!isInstalled) {
    throw new Error(`Module ${module.id} is not installed in this guild.`);
  }

  // Hook first too: if it fails, the module stays enabled with its commands.
  await module.onUninstall?.(readyClient(), guild, module.registry);

  // Uninstall the commands
  await uninstallModuleCommandsIn(readyClient(), module, guild);

  // Change the module state in the database
  await moduleService.disableModule(module.id, guild);
  logger.info(
    `Module disabled | module = ${module.id} | guildId = ${guild.id}`
  );
}
