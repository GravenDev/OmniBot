import { MessageFlags, type ButtonInteraction } from "discord.js";
import { saveConfigValue } from "#core/config/config-edit.js";
import configService from "#core/config/services/config.service.js";
import {
  ConfigType,
  type ConfigProvider,
  type ConfigSchema,
} from "#lib/module/config.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";
import { formatDuration, parseDuration } from "#lib/time/duration.js";
import { ConfigTypeHandler } from "./config-handler.js";
import { editedModule, showSavedPanel, valueModal } from "./value-modal.js";

export default class DurationConfigHandler extends ConfigTypeHandler<ConfigType.DURATION> {
  constructor() {
    super(ConfigType.DURATION);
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
        customId: `set-config-duration-modal:${module.id}:${key.toString()}`,
        title: config.t("setConfig.title", { key: key.toString() }),
        label: config.t("setConfig.label", { type: config.t("type.duration") }),
        value: typeof current === "number" ? formatDuration(current) : "",
        placeholder: config.t("config.duration.placeholder"),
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
  customId: "set-config-duration-modal",
  access: "admin",
  check: (interaction) => interaction.isModalSubmit(),
  execute: async (interaction, [moduleId, key]) => {
    const edited = await editedModule(interaction, moduleId, key);
    if (!edited) {
      return;
    }
    const { module, configKey } = edited;

    const raw = interaction.fields.getTextInputValue("value");
    const seconds = parseDuration(raw);
    const entry = (module.config as ConfigSchema)[configKey];
    const max = entry?.type === ConfigType.DURATION ? entry.max : undefined;

    if (seconds === null || (max !== undefined && seconds > max)) {
      const config = await configService.getConfigForModuleIn(
        module,
        interaction.guildId!
      );
      await interaction.reply({
        content:
          seconds === null
            ? config.t("config.duration.invalid", { value: raw })
            : config.t("config.duration.tooLong", {
                value: raw,
                max: formatDuration(max!),
              }),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const components = await saveConfigValue(
      module,
      interaction.guildId!,
      configKey,
      seconds
    );

    await showSavedPanel(interaction, components);
  },
});
