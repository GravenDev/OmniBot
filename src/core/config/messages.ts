import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
} from "discord.js";
import { Colors } from "#lib/discord/colors.js";
import {
  ConfigType,
  formatConfigValue,
  getConfigTypeName,
  isChannelRecordsEntry,
  type ChannelRecord,
  type ConfigEntry,
  type ConfigProvider,
  type ConfigSchema,
} from "#lib/module/config.js";
import type { Module } from "#lib/module/module.js";

/**
 * Renders a config value for display.
 *
 * Entity values (user/role/channel/category) stringify to mentions
 * (`<@&id>`, `<#id>`, …) which Discord only renders as names **outside** code
 * formatting, so they are shown bare; scalars stay in backticks. Lists are
 * joined; unset values show `—`.
 */
function renderCurrentValue(
  option: ConfigEntry<ConfigType>,
  value: unknown,
  locale: string
): string {
  if (isChannelRecordsEntry(option)) {
    return renderChannelRecords(value as ChannelRecord[] | undefined);
  }

  const items = (Array.isArray(value) ? value : [value]).filter(
    (item) => item !== null && item !== undefined
  );
  if (items.length === 0) {
    return "—";
  }

  const type = option.type;
  const baseType = Array.isArray(type) ? type[0] : type;
  // Mentions and emojis are left bare so Discord renders them; inside a code
  // span a custom emoji would show as its raw `<:name:id>` markup.
  const isRendered =
    baseType === ConfigType.USER ||
    baseType === ConfigType.ROLE ||
    baseType === ConfigType.CHANNEL ||
    baseType === ConfigType.CATEGORY ||
    baseType === ConfigType.EMOJI;

  return items
    .map((item) =>
      isRendered
        ? String(item)
        : `\`${formatConfigValue(option, item, locale)}\``
    )
    .join(", ");
}

const CHANNEL_RECORDS_SHOWN = 5;

function renderChannelRecords(records: ChannelRecord[] | undefined): string {
  if (!records || records.length === 0) {
    return "—";
  }
  const shown = records
    .slice(0, CHANNEL_RECORDS_SHOWN)
    .map(({ channelId }) => `<#${channelId}>`)
    .join(", ");
  const hidden = records.length - CHANNEL_RECORDS_SHOWN;
  return hidden > 0 ? `${shown} +${hidden}` : shown;
}

export function isStoredConfigKey(module: Module, key: string): boolean {
  return !isChannelRecordsEntry((module.config as ConfigSchema)[key]);
}
/**
 * Fields rendered per page. Each field costs 3 components (section + text +
 * button) and the message-wide cap is 40, so a page is kept well under it,
 * leaving room for the header and the pagination row.
 */
export const CONFIG_FIELDS_PER_PAGE = 10;

/**
 * The page of the config panel that contains `key`, derived from its position
 * in the schema. Lets an edit re-render the page the field lives on instead of
 * snapping back to page 0 — no page state needs threading through customIds.
 */
export function configPageOfKey(module: Module, key: string): number {
  const index = Object.keys(module.config as ConfigSchema).indexOf(key);
  return index < 0 ? 0 : Math.floor(index / CONFIG_FIELDS_PER_PAGE);
}

export const configurationMessage = <TSchema extends ConfigSchema>(
  module: Module<TSchema>,
  config: ConfigProvider<TSchema>,
  page = 0
): ContainerBuilder[] => {
  const container = new ContainerBuilder().setAccentColor(Colors.Turquoise);

  const schema = config.schema;
  const keys = Object.keys(schema);
  const pageCount = Math.max(
    1,
    Math.ceil(keys.length / CONFIG_FIELDS_PER_PAGE)
  );
  const currentPage = Math.min(Math.max(page, 0), pageCount - 1);

  const modName = config.t("modules." + module.id + ".name", {
    defaultValue: module.name,
  });
  let header = config.t("config.header", { moduleName: modName });
  if (pageCount > 1) {
    header +=
      "\n" +
      config.t("config.page", { current: currentPage + 1, total: pageCount });
  }
  container.addTextDisplayComponents((text) => text.setContent(header));
  container.addSeparatorComponents((separator) => separator.setDivider(true));

  const pageKeys = keys.slice(
    currentPage * CONFIG_FIELDS_PER_PAGE,
    currentPage * CONFIG_FIELDS_PER_PAGE + CONFIG_FIELDS_PER_PAGE
  );

  for (const key of pageKeys) {
    const option = schema[key];
    if (!option) continue;

    const value = config.get(key);
    const section = new SectionBuilder();
    const optName = config.t("config." + key + ".name", {
      defaultValue: option.name,
    });
    const optDesc = config.t("config." + key + ".description", {
      defaultValue: option.description,
    });
    // Flag any field the admin hasn't set (showing a default — or nothing, for
    // a field without one), so they can tell at a glance what they've changed.
    const renderedValue =
      renderCurrentValue(option, value, config.locale) +
      (config.isSet(key) || !isStoredConfigKey(module, key)
        ? ""
        : config.t("config.defaultSuffix"));
    section.addTextDisplayComponents((text) =>
      text.setContent(
        config.t("config.option", {
          typeName: getConfigTypeName(option.type, config.t),
          optionName: optName,
          optionDesc: optDesc,
          currentValue: config.t("config.currentValue", {
            value: renderedValue,
          }),
        })
      )
    );

    if (option.type !== ConfigType.BOOLEAN) {
      section.setButtonAccessory((button) =>
        button
          .setCustomId(`configure-module:${module.id}:${key}`)
          .setEmoji({
            id: "1408086699720052776",
            name: "rename",
          })
          .setStyle(ButtonStyle.Primary)
      );
    } else {
      section.setButtonAccessory((button) =>
        button
          .setCustomId(`toggle-option:${module.id}:${key}`)
          .setEmoji({
            id: value ? "1410625083151618188" : "1410625093901484145",
            name: value ? "toggleon" : "toggleoff",
          })
          .setStyle(value ? ButtonStyle.Success : ButtonStyle.Danger)
      );
    }

    container.addSectionComponents(section);
  }

  if (keys.length === 0) {
    container.addTextDisplayComponents((text) =>
      text.setContent(config.t("config.noConfig"))
    );
  } else {
    // Single bottom row: pagination (when multipage) on the left, then the
    // reset control last so it sits on the right. The target page is encoded in
    // each customId so the handler can re-render in place.
    const row = new ActionRowBuilder<ButtonBuilder>();

    if (pageCount > 1) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`config-page:${module.id}:${currentPage - 1}`)
          .setLabel(config.t("config.previous"))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(currentPage === 0),
        new ButtonBuilder()
          .setCustomId(`config-page:${module.id}:${currentPage + 1}`)
          .setLabel(config.t("config.next"))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(currentPage === pageCount - 1)
      );
    }

    // Reset opens an ephemeral field picker; disabled when nothing is
    // overridden (every field already on its default), so it is never a no-op.
    const hasOverrides = keys.some(
      (key) => isStoredConfigKey(module, key) && config.isSet(key)
    );
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`reset-config:${module.id}:${currentPage}`)
        .setLabel(config.t("config.reset.button"))
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!hasOverrides)
    );

    container.addActionRowComponents(row);
  }

  return [container];
};
