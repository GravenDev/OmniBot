import { MessageFlags, type ButtonInteraction } from "discord.js";
import { saveConfigValue } from "#core/config/config-edit.js";
import configService from "#core/config/services/config.service.js";
import {
  ConfigType,
  ConfigValidator,
  type ConfigProvider,
  type ConfigSchema,
} from "#lib/module/config.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";
import { ConfigTypeHandler } from "./config-handler.js";
import { editedModule, showSavedPanel, valueModal } from "./value-modal.js";

export default class NumberConfigHandler extends ConfigTypeHandler<ConfigType.NUMBER> {
  constructor() {
    super(ConfigType.NUMBER);
  }

  public override async replyToEditRequest<TSchema extends ConfigSchema>(
    interaction: ButtonInteraction,
    module: Module<TSchema>,
    config: ConfigProvider<TSchema>,
    key: keyof TSchema,
    _sourceMessageId: string
  ): Promise<void> {
    await interaction.showModal(
      valueModal({
        customId: `set-config-number-modal:${module.id}:${key.toString()}`,
        title: config.t("setConfig.title", { key: key.toString() }),
        label: config.t("setConfig.label", { type: "number" }),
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
  customId: "set-config-number-modal",
  access: "admin",
  check: (interaction) => interaction.isModalSubmit(),
  execute: async (interaction, [moduleId, key]) => {
    const edited = await editedModule(interaction, moduleId, key);
    if (!edited) {
      return;
    }
    const { module, configKey } = edited;

    const raw = interaction.fields.getTextInputValue("value");

    if (!ConfigValidator[ConfigType.NUMBER](raw)) {
      const config = await configService.getConfigForModuleIn(
        module,
        interaction.guildId!
      );
      await interaction.reply({
        content: config.t("config.number.invalid", { value: raw }),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const components = await saveConfigValue(
      module,
      interaction.guildId!,
      configKey,
      Number(raw)
    );

    await showSavedPanel(interaction, components);
  },
});
