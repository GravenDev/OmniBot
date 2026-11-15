import { ComponentType } from "discord.js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  ConfigProvider,
  ConfigType,
  type ConfigData,
  type ConfigSchema,
} from "#lib/module/config.js";
import type { Module } from "#lib/module/module.js";
import {
  COMPONENTS_LIMIT,
  componentCount,
  initTestI18n,
} from "#lib/testing.js";
import { addTranslations } from "#lib/text/i18n.js";
import {
  CONFIG_FIELDS_PER_PAGE,
  configPageOfKey,
  configurationMessage,
} from "./messages.js";

beforeAll(async () => {
  await initTestI18n("core", {
    en: {
      "config.previous": "◀ Previous",
      "config.next": "Next ▶",
      "config.noConfig": "This module has no configuration available.",
      "config.currentValue": "Current: {{value}}",
      "config.page": "-# Page {{current}}/{{total}}",
    },
  });
});

function moduleWithFields(count: number): Module<ConfigSchema> {
  const schema = Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `field${i}`,
      { name: `Field ${i}`, description: "desc", type: ConfigType.STRING },
    ])
  ) as ConfigSchema;
  return { id: "mod", name: "Mod", config: schema } as Module<ConfigSchema>;
}

function panel(module: Module<ConfigSchema>, page = 0) {
  const config = new ConfigProvider(
    module,
    {} as ConfigData<ConfigSchema>,
    "en"
  );
  return configurationMessage(module, config, page)[0]!.toJSON();
}

describe("configurationMessage pagination", () => {
  it("keeps every page under Discord's 40-component cap, even with many fields", () => {
    const module = moduleWithFields(CONFIG_FIELDS_PER_PAGE * 3 + 1);
    const pages = Math.ceil(
      (CONFIG_FIELDS_PER_PAGE * 3 + 1) / CONFIG_FIELDS_PER_PAGE
    );

    for (let page = 0; page < pages; page++) {
      expect(componentCount([panel(module, page)])).toBeLessThanOrEqual(
        COMPONENTS_LIMIT
      );
    }
  });

  it("renders at most CONFIG_FIELDS_PER_PAGE fields per page", () => {
    const module = moduleWithFields(14);

    expect(componentCount([panel(module, 0)], ComponentType.Section)).toBe(
      CONFIG_FIELDS_PER_PAGE
    );
    expect(componentCount([panel(module, 1)], ComponentType.Section)).toBe(
      14 - CONFIG_FIELDS_PER_PAGE
    );
  });

  it("uses one bottom row; pagination buttons appear only when multipage", () => {
    const single = moduleWithFields(CONFIG_FIELDS_PER_PAGE);
    const multi = moduleWithFields(CONFIG_FIELDS_PER_PAGE + 1);

    // A single combined bottom row in both cases (reset lives there).
    expect(componentCount([panel(single)], ComponentType.ActionRow)).toBe(1);
    expect(componentCount([panel(multi)], ComponentType.ActionRow)).toBe(1);

    // Both show 10 field rows on page 0, so the two extra buttons on the
    // multipage panel are exactly the prev/next pagination controls.
    expect(
      componentCount([panel(multi)], ComponentType.Button) -
        componentCount([panel(single)], ComponentType.Button)
    ).toBe(2);
  });

  it("clamps an out-of-range page to the last page", () => {
    const module = moduleWithFields(14);

    // Page 99 clamps to page 1 (the last), which holds the remaining 4 fields.
    expect(componentCount([panel(module, 99)], ComponentType.Section)).toBe(
      14 - CONFIG_FIELDS_PER_PAGE
    );
  });
});

describe("configurationMessage current value", () => {
  beforeAll(() => {
    addTranslations("en", "core", { "config.option": "{{currentValue}}" });
  });

  function currentValueOf(type: ConfigType, value: string): string {
    const module = {
      id: "mod",
      name: "Mod",
      config: { field: { name: "Field", description: "desc", type } },
    } as unknown as Module<ConfigSchema>;
    const config = new ConfigProvider(
      module,
      { field: value } as ConfigData<ConfigSchema>,
      "en"
    );
    const json = JSON.stringify(
      configurationMessage(module, config)[0]!.toJSON()
    );
    return json.match(/Current: ([^"]*)/)![1]!;
  }

  it("leaves a custom emoji bare so Discord renders it", () => {
    expect(
      currentValueOf(ConfigType.EMOJI, "<:delete:1408086702182109254>")
    ).toBe("<:delete:1408086702182109254>");
  });

  it("keeps other scalar values in a code span", () => {
    expect(currentValueOf(ConfigType.STRING, "hello")).toBe("`hello`");
  });
});

describe("configurationMessage channel records", () => {
  beforeAll(() => {
    addTranslations("en", "core", {
      "config.option": "{{currentValue}}",
      "config.defaultSuffix": " (default)",
    });
  });

  const module = {
    id: "mod",
    name: "Mod",
    config: {
      reactions: {
        name: "Reactions",
        description: "desc",
        type: ConfigType.CHANNEL_RECORDS,
      },
    },
  } as unknown as Module<ConfigSchema>;

  function render(channelIds: string[]) {
    const config = new ConfigProvider(
      module,
      {
        reactions: channelIds.map((channelId) => ({ channelId, values: {} })),
      } as ConfigData<ConfigSchema>,
      "en"
    );
    return JSON.stringify(configurationMessage(module, config)[0]!.toJSON());
  }

  it("lists the configured channels, then how many more", () => {
    const json = render(["1", "2", "3", "4", "5", "6", "7"]);
    expect(json).toContain("Current: <#1>, <#2>, <#3>, <#4>, <#5> +2");
  });

  it("never flags the records as a default", () => {
    expect(render([])).toContain("Current: —");
    expect(render([])).not.toContain("(default)");
  });

  it("leaves the reset button disabled: records are not a stored value", () => {
    const reset = JSON.parse(render(["1"]))
      .components.flatMap((c: { components?: unknown[] }) => c.components ?? [])
      .find((c: { custom_id?: string }) =>
        c.custom_id?.startsWith("reset-config:")
      );
    expect(reset.disabled).toBe(true);
  });
});

describe("configPageOfKey", () => {
  const module = moduleWithFields(14);

  it("maps a key to the page holding it", () => {
    expect(configPageOfKey(module, "field0")).toBe(0);
    expect(configPageOfKey(module, "field9")).toBe(0);
    expect(configPageOfKey(module, "field10")).toBe(1);
    expect(configPageOfKey(module, "field13")).toBe(1);
  });

  it("falls back to page 0 for an unknown key", () => {
    expect(configPageOfKey(module, "missing")).toBe(0);
  });
});
