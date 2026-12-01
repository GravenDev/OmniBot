import { MessageFlags, type ButtonInteraction } from "discord.js";
import { saveConfigValue } from "#core/config/config-edit.js";
import configService from "#core/config/services/config.service.js";
import {
  ConfigType,
  fetchGuildEmojis,
  resolveEmoji,
  type ConfigProvider,
  type ConfigSchema,
} from "#lib/module/config.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";
import { ConfigTypeHandler } from "./config-handler.js";
import { editedModule, showSavedPanel, valueModal } from "./value-modal.js";

export default class EmojiConfigHandler extends ConfigTypeHandler<ConfigType.EMOJI> {
  constructor() {
    super(ConfigType.EMOJI);
  }

  public override async replyToEditRequest<TSchema extends ConfigSchema>(
    interaction: ButtonInteraction,
    module: Module<TSchema>,
    config: ConfigProvider<TSchema>,
    key: keyof TSchema,
    _sourceMessageId: string
  ): Promise<void> {
    const current = config.get(key);

    await interaction.showModal(
      valueModal({
        customId: `set-config-emoji-modal:${module.id}:${key.toString()}`,
        title: config.t("setConfig.title", { key: key.toString() }),
        label: config.t("setConfig.label", { type: config.t("type.emoji") }),
        value: typeof current === "string" ? current : "",
        placeholder: config.t("config.emoji.placeholder"),
      })
    );
  }

  public override async registerEditionInteractionHandlers(
    registry: Registry
  ): Promise<void> {
    registry.register(handleModalSubmit);
  }
}

const handleModalSubmit = declareInteractionHandler({
  customId: "set-config-emoji-modal",
  access: "admin",
  check: (interaction) => interaction.isModalSubmit(),
  execute: async (interaction, [moduleId, key]) => {
    const edited = await editedModule(interaction, moduleId, key);
    if (!edited) {
      return;
    }
    const { module, configKey } = edited;

    const typed = interaction.fields.getTextInputValue("value").trim();
    const value = resolveEmoji(
      typed,
      await fetchGuildEmojis(interaction.guild)
    );

    if (!value) {
      const config = await configService.getConfigForModuleIn(
        module,
        interaction.guildId!
      );
      await interaction.reply({
        content: config.t("config.emoji.invalid", { value: typed }),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const components = await saveConfigValue(
      module,
      interaction.guildId!,
      configKey,
      value
    );

    await showSavedPanel(interaction, components);
  },
});
