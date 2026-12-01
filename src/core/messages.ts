import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
} from "discord.js";
import { portalNames } from "#core/boot/intent-guard.js";
import type moduleService from "#core/guild-modules/services/module.service.js";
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
import type { TFunction } from "#lib/text/i18n.js";

/**
 * Replaces the `/modules` panel while an administrator confirms disabling a
 * module that deletes data: the warning, then confirm or cancel.
 */
export function disableConfirmationMessage(
  moduleId: string,
  moduleName: string,
  warning: string,
  t: TFunction
): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(Colors.Red)
    .addTextDisplayComponents(
      (text) =>
        text.setContent(t("modules.confirmDisableTitle", { moduleName })),
      (text) => text.setContent(warning)
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId("disable-module-confirm:" + moduleId)
          .setLabel(t("modules.confirmDisable"))
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId("disable-module-cancel:" + moduleId)
          .setLabel(t("modules.cancelDisable"))
          .setStyle(ButtonStyle.Secondary)
      )
    );
}

type ModulesState = Awaited<
  ReturnType<typeof moduleService.getAllModulesStateIn>
>;
type UnavailableModulesState = Awaited<
  ReturnType<typeof moduleService.getUnavailableModulesStateIn>
>;

/**
 * Modules rendered per page. Each costs 3 components (section + text +
 * button), so a page stays far below Discord's 40-component cap whatever the
 * number of modules.
 */
export const MODULES_PER_PAGE = 5;

/**
 * The page of the `/modules` panel that lists `moduleId`, so that enabling or
 * disabling a module re-renders the page it is on. Unavailable modules come
 * after the loaded ones, as in the panel.
 */
export function modulesPageOf(
  moduleId: string,
  modulesState: ModulesState,
  unavailable: UnavailableModulesState = []
): number {
  const index = [...modulesState, ...unavailable].findIndex(
    (state) => state.module.id === moduleId
  );
  return index < 0 ? 0 : Math.floor(index / MODULES_PER_PAGE);
}

export const modulesMessage = (
  modulesState: ModulesState,
  t: TFunction,
  unavailable: UnavailableModulesState = [],
  page = 0
) => {
  const total = modulesState.length + unavailable.length;
  const pageCount = Math.max(1, Math.ceil(total / MODULES_PER_PAGE));
  const currentPage = Math.min(Math.max(page, 0), pageCount - 1);
  const first = currentPage * MODULES_PER_PAGE;
  const last = first + MODULES_PER_PAGE;

  const container = new ContainerBuilder().setAccentColor(Colors.Turquoise);
  let description = t("modules.description");
  if (pageCount > 1) {
    description +=
      "\n" + t("config.page", { current: currentPage + 1, total: pageCount });
  }
  container.addTextDisplayComponents(
    (text) => text.setContent(t("modules.title")),
    (text) => text.setContent(description)
  );
  container.addSeparatorComponents((separator) => separator.setDivider(true));

  for (const state of modulesState.slice(first, last)) {
    const emoji = state.enabled ? "✅" : "❌";

    const modName = t("modules." + state.module.id + ".name", {
      defaultValue: state.module.name,
    });
    const modDesc = t("modules." + state.module.id + ".description", {
      defaultValue: state.module.description,
    });
    const versionSuffix = state.enabled ? ` (${state.enabledVersion})` : "";
    container.addSectionComponents((section) =>
      section
        .addTextDisplayComponents((text) =>
          text.setContent(
            t("modules.item", {
              emoji,
              moduleName: modName,
              version: versionSuffix,
              description: modDesc,
            })
          )
        )
        .setButtonAccessory((button) =>
          button
            .setCustomId(
              state.enabled
                ? "disable-module:" + state.module.id
                : "enable-module:" + state.module.id
            )
            .setLabel(
              state.enabled ? t("modules.disable") : t("modules.enable")
            )
            .setStyle(state.enabled ? ButtonStyle.Danger : ButtonStyle.Success)
        )
    );
  }

  // Listed so admins know why a module is missing, with a button that cannot
  // be pressed: the module is not loaded, so it cannot be enabled.
  const unavailableFirst = Math.max(0, first - modulesState.length);
  const unavailableLast = Math.max(0, last - modulesState.length);
  for (const state of unavailable.slice(unavailableFirst, unavailableLast)) {
    const modName = t("modules." + state.module.id + ".name", {
      defaultValue: state.module.name,
    });
    const modDesc = t("modules." + state.module.id + ".description", {
      defaultValue: state.module.description,
    });
    const reason = t(
      state.enabled ? "modules.unavailableKept" : "modules.unavailableReason",
      { intents: portalNames(state.missingIntents) }
    );
    container.addSectionComponents((section) =>
      section
        .addTextDisplayComponents((text) =>
          text.setContent(
            t("modules.item", {
              emoji: "🚫",
              moduleName: modName,
              version: "",
              description: modDesc,
            }) +
              "\n" +
              reason
          )
        )
        .setButtonAccessory((button) =>
          button
            .setCustomId("unavailable-module:" + state.module.id)
            .setLabel(t("modules.unavailable"))
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true)
        )
    );
  }

  // The target page is encoded in each customId so the handler can re-render
  // in place, as in the /config panel.
  if (pageCount > 1) {
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`modules-page:${currentPage - 1}`)
          .setLabel(t("config.previous"))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(currentPage === 0),
        new ButtonBuilder()
          .setCustomId(`modules-page:${currentPage + 1}`)
          .setLabel(t("config.next"))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(currentPage === pageCount - 1)
      )
    );
  }

  return container;
};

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
 * Welcome panel sent on `guildCreate` (system channel, or DM to the owner as
 * a fallback). Deliberately generic: it never details a restored state.
 */
export const guildWelcomeMessage = (t: TFunction): ContainerBuilder[] => {
  const container = new ContainerBuilder().setAccentColor(Colors.Turquoise);
  container.addTextDisplayComponents(
    (text) => text.setContent(t("guild.welcome.title")),
    (text) => text.setContent(t("guild.welcome.body")),
    (text) => text.setContent(t("guild.welcome.hint"))
  );
  return [container];
};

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
