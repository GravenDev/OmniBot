import { MessageFlags, type ButtonInteraction } from "discord.js";
import configService from "#core/config/services/config.service.js";
import { errorMessageKey } from "#core/error-message.js";
import { uninstallModule } from "#core/guild-modules/module-installer.js";
import { modulesPanel } from "#core/guild-modules/panel.js";
import type { Module } from "#lib/module/module.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { createT, type TFunction } from "#lib/text/i18n.js";

const logger = loggerMaker("core");

/**
 * The module's warning before it is disabled on the guild, or null when it
 * declares none or nothing would be lost. A warning that cannot be computed
 * still asks for confirmation, with a generic text: never disable silently a
 * module that said it deletes data.
 */
export async function uninstallWarningOf(
  module: Module,
  guildId: string,
  coreT: TFunction
): Promise<string | null> {
  if (!module.uninstallWarning) {
    return null;
  }
  try {
    const locale = await configService.getLocaleForGuild(guildId);
    return await module.uninstallWarning(guildId, createT(locale, module.id));
  } catch (err) {
    logger.error(
      { err },
      `Uninstall warning failed | moduleId = ${module.id} | guildId = ${guildId}`
    );
    return coreT("modules.confirmDisableUnknown");
  }
}

/** Disables the module, then shows the `/modules` panel at its page. */
export async function disableAndRefresh(
  interaction: ButtonInteraction,
  module: Module,
  coreT: TFunction
): Promise<void> {
  const defer = await interaction.deferUpdate();

  try {
    await uninstallModule(module, interaction.guild!);
  } catch (err) {
    logger.warn(
      { err },
      `Module disable failed | module = ${module.id} | guildId = ${interaction.guildId} | userId = ${interaction.user.id}`
    );
    await interaction.followUp({
      content: coreT(errorMessageKey(err, "interaction.failedDisable")),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await defer.edit({
    components: [await modulesPanel(interaction.guildId!, coreT, module.id)],
    flags: MessageFlags.IsComponentsV2,
  });
}
