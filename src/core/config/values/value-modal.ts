import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ModalSubmitInteraction,
} from "discord.js";
import {
  resolveConfigurableModule,
  type saveConfigValue,
} from "#core/config/config-edit.js";
import configService from "#core/config/services/config.service.js";
import { replyWithCoreT } from "#core/core-t.js";
import type { Module } from "#lib/module/module.js";

export interface ValueModal {
  customId: string;
  title: string;
  label: string;
  value: string;
  placeholder?: string;
}

/** The one-field modal /config edits a text, a number, a duration or an emoji with. */
export function valueModal({
  customId,
  title,
  label,
  value,
  placeholder,
}: ValueModal): ModalBuilder {
  const input = new TextInputBuilder().setCustomId("value").setLabel(label);
  if (placeholder !== undefined) {
    input.setPlaceholder(placeholder);
  }
  input.setValue(value).setStyle(TextInputStyle.Short).setRequired(true);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(input)
    );
}

/**
 * The module and the option a /config button or modal edits, or null once the
 * admin is told the module or the option no longer exists.
 */
export async function editedModule(
  interaction: Parameters<typeof replyWithCoreT>[0],
  moduleId: string | undefined,
  key: string | undefined
): Promise<{ module: Module; configKey: keyof Module["config"] } | null> {
  const module = resolveConfigurableModule(moduleId);
  if (!module || !configService.isConfigKey(module, key)) {
    await replyWithCoreT(interaction, "interaction.configOptionNotFound");
    return null;
  }
  return { module, configKey: key };
}

/**
 * Shows the panel once a value is saved: in place when the modal was opened
 * from it, to the admin alone otherwise.
 */
export async function showSavedPanel(
  interaction: ModalSubmitInteraction,
  components: Awaited<ReturnType<typeof saveConfigValue>>
): Promise<void> {
  if (interaction.isFromMessage()) {
    await interaction.update({
      components,
      flags: MessageFlags.IsComponentsV2,
    });
  } else {
    await interaction.reply({
      components,
      flags: MessageFlags.Ephemeral + MessageFlags.IsComponentsV2,
    });
  }
}
