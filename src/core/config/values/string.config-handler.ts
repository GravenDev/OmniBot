import { ButtonInteraction } from "discord.js";
import { saveConfigValue } from "#core/config/config-edit.js";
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
import { editedModule, showSavedPanel, valueModal } from "./value-modal.js";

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
    await interaction.showModal(
      valueModal({
        customId: `set-string-config-modal:${module.id}:${key}`,
        title: config.t("setConfig.title", { key }),
        label: config.t("setConfig.label", { type: "text" }),
        value: (config.get(key) ?? "").toString(),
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
  customId: "set-string-config-modal",
  access: "admin",
  check: (interaction) => interaction.isModalSubmit(),
  execute: async (interaction, [moduleId, key]) => {
    const edited = await editedModule(interaction, moduleId, key);
    if (!edited) {
      return;
    }
    const { module, configKey } = edited;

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

    await showSavedPanel(interaction, components);
  },
});
