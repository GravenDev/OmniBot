import { ComponentType, GatewayIntentBits } from "discord.js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  COMPONENTS_LIMIT,
  componentCount,
  initTestI18n,
} from "#lib/testing.js";
import { createT } from "#lib/text/i18n.js";
import { MODULES_PER_PAGE, modulesMessage, modulesPageOf } from "./messages.js";

beforeAll(async () => {
  await initTestI18n("core", {
    en: {
      "config.previous": "◀ Previous",
      "config.next": "Next ▶",
      "modules.item":
        "{{emoji}} `{{moduleName}}`{{version}}\n> {{description}}",
      "modules.enable": "Enable",
      "modules.description": "Legend.",
      "config.page": "-# Page {{current}}/{{total}}",
      "modules.unavailable": "Unavailable",
      "modules.unavailableReason": "> Not granted: {{intents}}.",
      "modules.unavailableKept": "> Not granted: {{intents}}. Kept.",
    },
  });
});

describe("modulesMessage unavailable modules", () => {
  const t = createT("en", "core");
  const loaded = {
    module: { id: "latex", name: "LaTeX", description: "Formulas." },
    enabled: false,
    enabledVersion: undefined,
  };
  const stats = (enabled: boolean) => ({
    module: { id: "server-stats", name: "Server Stats", description: "Stats." },
    enabled,
    missingIntents: [GatewayIntentBits.GuildMembers],
  });

  function sections(json: { components: unknown[] }) {
    return json.components.filter(
      (component) =>
        (component as { type: number }).type === ComponentType.Section
    ) as {
      components: { content: string }[];
      accessory: { custom_id: string; label: string; disabled?: boolean };
    }[];
  }

  it("lists an unavailable module after the others, with a disabled button", () => {
    const json = modulesMessage([loaded], t, [stats(false)]).toJSON();
    const [first, last] = sections(json);

    expect(first!.accessory.custom_id).toBe("enable-module:latex");
    expect(last!.components[0]!.content).toBe(
      "🚫 `Server Stats`\n> Stats.\n> Not granted: Server Members."
    );
    expect(last!.accessory).toMatchObject({
      custom_id: "unavailable-module:server-stats",
      label: "Unavailable",
      disabled: true,
    });
  });

  it("says that an enabled module keeps its activation", () => {
    const json = modulesMessage([], t, [stats(true)]).toJSON();

    expect(sections(json)[0]!.components[0]!.content).toBe(
      "🚫 `Server Stats`\n> Stats.\n> Not granted: Server Members. Kept."
    );
  });
});

describe("modulesMessage pagination", () => {
  const t = createT("en", "core");
  const loaded = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      module: { id: `mod${i}`, name: `Mod ${i}`, description: "desc" },
      enabled: false,
      enabledVersion: undefined,
    }));
  const unavailable = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      module: { id: `off${i}`, name: `Off ${i}`, description: "desc" },
      enabled: false,
      missingIntents: [GatewayIntentBits.GuildMembers],
    }));

  function buttonIds(json: unknown): string[] {
    const ids: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const record = node as {
        type?: number;
        custom_id?: string;
        components?: unknown[];
        accessory?: unknown;
      };
      if (record.type === ComponentType.Button && record.custom_id) {
        ids.push(record.custom_id);
      }
      record.components?.forEach(walk);
      walk(record.accessory);
    };
    walk(json);
    return ids;
  }

  it("shows every module on one page, without navigation, up to the page size", () => {
    const json = modulesMessage(loaded(MODULES_PER_PAGE), t).toJSON();

    expect(componentCount([json], ComponentType.Section)).toBe(
      MODULES_PER_PAGE
    );
    expect(componentCount([json], ComponentType.ActionRow)).toBe(0);
    expect(JSON.stringify(json)).not.toContain("Page");
  });

  it("splits the modules into pages of MODULES_PER_PAGE with navigation", () => {
    const first = modulesMessage(loaded(7), t, [], 0).toJSON();
    const second = modulesMessage(loaded(7), t, [], 1).toJSON();

    expect(componentCount([first], ComponentType.Section)).toBe(5);
    expect(componentCount([second], ComponentType.Section)).toBe(2);
    expect(JSON.stringify(first)).toContain("Page 1/2");
    expect(buttonIds(second)).toEqual([
      "enable-module:mod5",
      "enable-module:mod6",
      "modules-page:0",
      "modules-page:2",
    ]);
  });

  it("disables the buttons that would leave the range", () => {
    const row = (page: number) =>
      (
        modulesMessage(loaded(7), t, [], page).toJSON().components as {
          type: number;
          components?: { disabled?: boolean }[];
        }[]
      ).find((component) => component.type === ComponentType.ActionRow)!
        .components!;

    expect(row(0).map((button) => button.disabled)).toEqual([true, false]);
    expect(row(1).map((button) => button.disabled)).toEqual([false, true]);
  });

  it("lists unavailable modules after the loaded ones, across pages", () => {
    const first = modulesMessage(loaded(4), t, unavailable(3), 0).toJSON();
    const second = modulesMessage(loaded(4), t, unavailable(3), 1).toJSON();

    expect(buttonIds(first).slice(0, 5)).toEqual([
      "enable-module:mod0",
      "enable-module:mod1",
      "enable-module:mod2",
      "enable-module:mod3",
      "unavailable-module:off0",
    ]);
    expect(buttonIds(second).slice(0, 2)).toEqual([
      "unavailable-module:off1",
      "unavailable-module:off2",
    ]);
  });

  it("clamps an out-of-range page to the last page", () => {
    const json = modulesMessage(loaded(7), t, [], 99).toJSON();

    expect(buttonIds(json)[0]).toBe("enable-module:mod5");
  });

  it("stays under Discord's 40-component cap with many modules", () => {
    const json = modulesMessage(loaded(30), t, unavailable(10), 3).toJSON();

    expect(componentCount([json])).toBeLessThanOrEqual(COMPONENTS_LIMIT);
  });

  it("finds the page that lists a module, unavailable ones included", () => {
    expect(modulesPageOf("mod4", loaded(7))).toBe(0);
    expect(modulesPageOf("mod5", loaded(7))).toBe(1);
    expect(modulesPageOf("off1", loaded(4), unavailable(3))).toBe(1);
    expect(modulesPageOf("missing", loaded(7))).toBe(0);
  });
});
