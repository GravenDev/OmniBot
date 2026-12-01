import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  SectionBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
} from "discord.js";
import {
  getConfigEntry,
  refreshSourceConfigMessage,
  resolveConfigurableModule,
} from "#core/config/config-edit.js";
import configService from "#core/config/services/config.service.js";
import { replyWithCoreT } from "#core/core-t.js";
import { Colors } from "#lib/discord/colors.js";
import {
  ConfigType,
  ConfigValidator,
  fetchGuildEmojis,
  getConfigTypeName,
  resolveEmoji,
  type ListOf,
  expandTypedShortcodes,
} from "#lib/module/config.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";
import type { TFunction } from "#lib/text/i18n.js";

/**
 * Editor for scalar list config values (STRING / NUMBER / BOOLEAN / EMOJI
 * lists).
 *
 * Discord has no native widget for editing an arbitrary list of scalars, so we
 * render a dedicated ephemeral message: one row per item with a remove button,
 * plus an "add" button. STRING/NUMBER/EMOJI add via a validated modal; BOOLEAN
 * items are toggled in place and "add" inserts a `false` directly.
 */

function baseType(entry: {
  type: ConfigType | ListOf<ConfigType>;
}): ConfigType {
  return (entry.type as ListOf<ConfigType>)[0];
}

function inputLabel(type: ConfigType, t: TFunction): string {
  switch (type) {
    case ConfigType.NUMBER:
      return t("scalarList.valueNumber");
    case ConfigType.BOOLEAN:
      return t("scalarList.valueBoolean");
    case ConfigType.EMOJI:
      return t("scalarList.valueEmoji");
    default:
      return t("scalarList.valueText");
  }
}

function parseScalar(raw: string, type: ConfigType): string | number | boolean {
  switch (type) {
    case ConfigType.NUMBER:
      return Number(raw);
    case ConfigType.BOOLEAN:
      return raw.toLowerCase() === "true";
    default:
      return raw;
  }
}

/**
 * Builds the list editor message components for the current values.
 *
 * `sourceMessageId` is the id of the public `/config` message that opened this
 * editor; it is threaded through the buttons' customIds so each edit can refresh
 * that message.
 */
export function scalarListEditorMessage(
  module: Module,
  key: string,
  values: unknown[],
  sourceMessageId: string,
  t: TFunction
): ContainerBuilder[] {
  const entry = getConfigEntry(module, key);
  const container = new ContainerBuilder().setAccentColor(Colors.Turquoise);

  const modName = t("modules." + module.id + ".name", {
    defaultValue: module.name,
  });
  const entryName = entry
    ? t("config." + key + ".name", { defaultValue: entry.name })
    : key;
  const entryDesc = entry
    ? t("config." + key + ".description", { defaultValue: entry.description })
    : "";
  const typeName = entry ? getConfigTypeName(entry.type, t) : "";

  container.addTextDisplayComponents((text) =>
    text.setContent(
      t("scalarList.header", {
        moduleName: modName,
        entryName,
        typeName,
        entryDesc,
      })
    )
  );
  container.addSeparatorComponents((separator) => separator.setDivider(true));

  const type = entry ? baseType(entry) : ConfigType.STRING;
  const idSuffix = `${module.id}:${key}:${sourceMessageId}`;

  if (values.length === 0) {
    container.addTextDisplayComponents((text) =>
      text.setContent(t("scalarList.empty"))
    );
  } else if (type === ConfigType.BOOLEAN) {
    values.forEach((value, index) => {
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`toggle-list-item:${idSuffix}:${index}`)
          .setLabel(
            t("scalarList.booleanItem", {
              index: String(index + 1),
              value: value ? "true" : "false",
            })
          )
          .setStyle(value ? ButtonStyle.Success : ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`remove-list-item:${idSuffix}:${index}`)
          .setLabel(t("scalarList.remove"))
          .setStyle(ButtonStyle.Secondary)
      );
      container.addActionRowComponents(row);
    });
  } else {
    values.forEach((value, index) => {
      const section = new SectionBuilder()
        .addTextDisplayComponents((text) =>
          text.setContent(
            type === ConfigType.EMOJI ? String(value) : `\`${String(value)}\``
          )
        )
        .setButtonAccessory((button) =>
          button
            .setCustomId(`remove-list-item:${idSuffix}:${index}`)
            .setLabel(t("scalarList.remove"))
            .setStyle(ButtonStyle.Danger)
        );
      container.addSectionComponents(section);
    });
  }

  const addRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`add-list-item:${idSuffix}`)
      .setLabel(t("scalarList.add"))
      .setStyle(ButtonStyle.Success)
  );
  container.addActionRowComponents(addRow);

  return [container];
}

/** Opens the list editor as a fresh ephemeral message. */
export async function openScalarListEditor(
  interaction: ButtonInteraction,
  module: Module,
  key: string,
  values: unknown[],
  sourceMessageId: string
): Promise<void> {
  const config = await configService.getConfigForModuleIn(
    module,
    interaction.guildId!
  );

  await interaction.reply({
    components: scalarListEditorMessage(
      module,
      key,
      values,
      sourceMessageId,
      config.t
    ),
    flags: MessageFlags.Ephemeral + MessageFlags.IsComponentsV2,
  });
}

const addListItem = declareInteractionHandler({
  customId: "add-list-item",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  execute: async (interaction, [moduleId, key, sourceMessageId]) => {
    const module = resolveConfigurableModule(moduleId);
    if (!module || !configService.isConfigKey(module, key)) {
      await replyWithCoreT(interaction, "interaction.configOptionNotFound");
      return;
    }

    const entry = getConfigEntry(module, key)!;
    const type = baseType(entry);

    if (type === ConfigType.BOOLEAN) {
      const provider = await configService.getConfigForModuleIn(
        module,
        interaction.guildId!
      );
      const values = [
        ...((provider.get(key) as unknown[] | undefined) ?? []),
        false,
      ];
      await configService.updateConfigForModuleIn(
        module,
        interaction.guildId!,
        {
          [key]: values,
        }
      );

      await interaction.update({
        components: scalarListEditorMessage(
          module,
          key,
          values,
          sourceMessageId!,
          provider.t
        ),
        flags: MessageFlags.IsComponentsV2,
      });
      await refreshSourceConfigMessage(
        interaction,
        module,
        sourceMessageId,
        key
      );
      return;
    }

    const config = await configService.getConfigForModuleIn(
      module,
      interaction.guildId!
    );

    const input = new TextInputBuilder()
      .setCustomId("value")
      .setLabel(inputLabel(type, config.t))
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    if (type === ConfigType.EMOJI) {
      input.setPlaceholder(config.t("config.emoji.placeholder"));
    }

    const modal = new ModalBuilder()
      .setCustomId(`add-list-item-modal:${module.id}:${key}:${sourceMessageId}`)
      .setTitle(config.t("scalarList.addTitle", { name: entry.name }))
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(input)
      );

    await interaction.showModal(modal);
  },
});

const toggleListItem = declareInteractionHandler({
  customId: "toggle-list-item",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  execute: async (interaction, [moduleId, key, sourceMessageId, indexRaw]) => {
    const module = resolveConfigurableModule(moduleId);
    if (!module || !configService.isConfigKey(module, key)) {
      await replyWithCoreT(interaction, "interaction.configOptionNotFound");
      return;
    }

    const provider = await configService.getConfigForModuleIn(
      module,
      interaction.guildId!
    );
    const values = [...((provider.get(key) as unknown[] | undefined) ?? [])];

    const index = Number(indexRaw);
    if (Number.isInteger(index) && index >= 0 && index < values.length) {
      values[index] = !values[index];
    }

    await configService.updateConfigForModuleIn(module, interaction.guildId!, {
      [key]: values,
    });

    await interaction.update({
      components: scalarListEditorMessage(
        module,
        key,
        values,
        sourceMessageId!,
        provider.t
      ),
      flags: MessageFlags.IsComponentsV2,
    });
    await refreshSourceConfigMessage(interaction, module, sourceMessageId, key);
  },
});

const addListItemModal = declareInteractionHandler({
  customId: "add-list-item-modal",
  access: "admin",
  check: (interaction) => interaction.isModalSubmit(),
  execute: async (interaction, [moduleId, key, sourceMessageId]) => {
    const module = resolveConfigurableModule(moduleId);
    if (!module || !configService.isConfigKey(module, key)) {
      await replyWithCoreT(interaction, "interaction.configOptionNotFound");
      return;
    }

    const type = baseType(getConfigEntry(module, key)!);
    const raw = interaction.fields.getTextInputValue("value").trim();
    const provider = await configService.getConfigForModuleIn(
      module,
      interaction.guildId!
    );

    let item: string | number | boolean | null;
    if (type === ConfigType.EMOJI) {
      item = resolveEmoji(raw, await fetchGuildEmojis(interaction.guild));
    } else if (type === ConfigType.STRING) {
      item = await expandTypedShortcodes(raw, () =>
        fetchGuildEmojis(interaction.guild)
      );
    } else {
      item = ConfigValidator[type](raw) ? parseScalar(raw, type) : null;
    }
    if (item === null) {
      await interaction.reply({
        content: provider.t(
          type === ConfigType.EMOJI
            ? "config.emoji.invalid"
            : "scalarList.invalidValue",
          { value: raw }
        ),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const values = [
      ...((provider.get(key) as unknown[] | undefined) ?? []),
      item,
    ];
    await configService.updateConfigForModuleIn(module, interaction.guildId!, {
      [key]: values,
    });

    const components = scalarListEditorMessage(
      module,
      key,
      values,
      sourceMessageId!,
      provider.t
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
    await refreshSourceConfigMessage(interaction, module, sourceMessageId, key);
  },
});

const removeListItem = declareInteractionHandler({
  customId: "remove-list-item",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  execute: async (interaction, [moduleId, key, sourceMessageId, indexRaw]) => {
    const module = resolveConfigurableModule(moduleId);
    if (!module || !configService.isConfigKey(module, key)) {
      await replyWithCoreT(interaction, "interaction.configOptionNotFound");
      return;
    }

    const provider = await configService.getConfigForModuleIn(
      module,
      interaction.guildId!
    );
    const values = [...((provider.get(key) as unknown[] | undefined) ?? [])];

    const index = Number(indexRaw);
    if (Number.isInteger(index) && index >= 0 && index < values.length) {
      values.splice(index, 1);
    }

    await configService.updateConfigForModuleIn(module, interaction.guildId!, {
      [key]: values,
    });

    await interaction.update({
      components: scalarListEditorMessage(
        module,
        key,
        values,
        sourceMessageId!,
        provider.t
      ),
      flags: MessageFlags.IsComponentsV2,
    });
    await refreshSourceConfigMessage(interaction, module, sourceMessageId, key);
  },
});

/** Registers the scalar list editor interaction handlers. */
export function registerScalarListEditorHandlers(registry: Registry): void {
  registry.register(addListItem);
  registry.register(addListItemModal);
  registry.register(removeListItem);
  registry.register(toggleListItem);
}
