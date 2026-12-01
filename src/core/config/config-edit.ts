import { MessageFlags } from "discord.js";
import coreModule from "#core/core.module.js";
import { modules } from "#core/runtime.js";
import configService from "#core/services/config.service.js";
import {
  configPageOfKey,
  configurationMessage,
} from "#core/utils/core-messages.js";
import {
  ConfigType,
  type ConfigEntry,
  type ConfigSchema,
} from "#lib/module/config.js";
import type { CompatibleInteraction } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("config");

/**
 * Resolves a configurable module (any installed module or the core module) by id.
 */
export function resolveConfigurableModule(
  moduleId: string | undefined
): Module | undefined {
  return [...modules, coreModule].find((module) => module.id === moduleId);
}

/**
 * Returns a module's config entry for a key, regardless of how the module's
 * schema is typed at the call site.
 */
export function getConfigEntry(
  module: Module,
  key: string
): ConfigEntry<ConfigType> | undefined {
  return (module.config as ConfigSchema)[key];
}

/** Whether a config entry holds a list (`ListOf<T>`) rather than a scalar. */
export function isListEntry(
  entry: ConfigEntry<ConfigType> | undefined
): boolean {
  return entry !== undefined && Array.isArray(entry.type);
}

/** Whether a config type is a plain scalar (edited via modal/editor, not a select). */
export function isScalarType(type: ConfigType): boolean {
  return (
    type === ConfigType.STRING ||
    type === ConfigType.NUMBER ||
    type === ConfigType.BOOLEAN ||
    type === ConfigType.EMOJI
  );
}

/**
 * Persists a single configuration value for a module and returns the refreshed
 * configuration message components.
 */
export async function saveConfigValue(
  module: Module,
  guildId: string,
  key: string,
  value: unknown
) {
  const updated = await configService.updateConfigForModuleIn(module, guildId, {
    [key]: value,
  });

  return configurationMessage(module, updated, configPageOfKey(module, key));
}

/**
 * Re-renders the public `/config` message (identified by `sourceMessageId`) with
 * the module's current configuration.
 *
 * Used by the ephemeral list/select editors, whose own interactions can only
 * update their ephemeral message — this propagates the change back to the
 * original public config panel so it stays in sync. The panel is re-rendered on
 * the page containing the edited `key`, not page 0.
 */
export async function refreshSourceConfigMessage(
  interaction: CompatibleInteraction,
  module: Module,
  sourceMessageId: string | undefined,
  key: string
): Promise<void> {
  await refreshSourceConfigMessageAtPage(
    interaction,
    module,
    sourceMessageId,
    configPageOfKey(module, key)
  );
}

/**
 * Like {@link refreshSourceConfigMessage} but re-renders an explicit page,
 * for edits that don't map to a single key (e.g. resetting several fields).
 */
export async function refreshSourceConfigMessageAtPage(
  interaction: CompatibleInteraction,
  module: Module,
  sourceMessageId: string | undefined,
  page: number
): Promise<void> {
  if (!sourceMessageId || !interaction.channelId) {
    return;
  }

  const provider = await configService.getConfigForModuleIn(
    module,
    interaction.guildId!
  );

  try {
    // interaction.channel can be null (e.g. on modal submits), so fall back to
    // fetching the channel by id.
    const channel =
      interaction.channel ??
      (await interaction.client.channels.fetch(interaction.channelId));
    if (!channel?.isTextBased()) {
      return;
    }

    const message = await channel.messages.fetch(sourceMessageId);
    await message.edit({
      components: configurationMessage(module, provider, page),
      flags: MessageFlags.IsComponentsV2,
    });
  } catch (err) {
    logger.warn(
      { err },
      `Could not refresh source config message | module = ${module.id} | messageId = ${sourceMessageId} | channelId = ${interaction.channelId} | guildId = ${interaction.guildId}`
    );
  }
}
