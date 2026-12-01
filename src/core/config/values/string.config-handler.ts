import {
  ActionRowBuilder,
  ButtonInteraction,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import {
  resolveConfigurableModule,
  saveConfigValue,
} from "#core/config/config-edit.js";
import configService from "#core/config/services/config.service.js";
import { replyWithCoreT } from "#core/core-t.js";
import {
  ConfigProvider,
  ConfigType,
  expandTypedShortcodes,
  type ConfigSchema,
  fetchGuildEmojis,
} from "#lib/module/config.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";
import { ConfigTypeHandler } from "./config-handler.js";

export default class StringConfigHandler extends ConfigTypeHandler<ConfigType.STRING> {
  constructor() {
    super(ConfigType.STRING);
  }

  public override async replyToEditRequest<TSchema extends ConfigSchema>(
    interaction: ButtonInteraction,
    module: Module<TSchema>,
    config: ConfigProvider<TSchema>,
    key: string,
    _sourceMessageId: string
  ): Promise<void> {
    const modal = new ModalBuilder()
      .setCustomId(`set-string-config-modal:${module.id}:${key}`)
      .setTitle(config.t("setConfig.title", { key }))
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId("value")
            .setLabel(config.t("setConfig.label", { type: "text" }))
            .setStyle(TextInputStyle.Short)
            .setValue((config.get(key) ?? "").toString())
            .setRequired(true)
        )
      );

    await interaction.showModal(modal);
  }

  public override async registerEditionInteractionHandlers(
    registry: Registry
  ): Promise<void> {
    registry.register(handleModalSubmit);
  }
}

const handleModalSubmit = declareInteractionHandler({
  customId: "set-string-config-modal",
  access: "admin",
  check: (interaction) => interaction.isModalSubmit(),
  execute: async (interaction, [moduleId, configKey]) => {
    const module = resolveConfigurableModule(moduleId);

    if (!module || !configService.isConfigKey(module, configKey)) {
      await replyWithCoreT(interaction, "interaction.configOptionNotFound");
      return;
    }

    const value = await expandTypedShortcodes(
      interaction.fields.getTextInputValue("value"),
      () => fetchGuildEmojis(interaction.guild)
    );

    const components = await saveConfigValue(
      module,
      interaction.guildId!,
      configKey,
      value
    );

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
  },
});
