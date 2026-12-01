import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigType } from "#lib/module/config.js";
import type { Declared } from "#lib/module/declared.js";
import type { InteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";

// Mock the persistence boundary so importing the editor does not boot the bot.
vi.mock("#core/core.module.js", () => ({
  default: {
    id: "core",
    name: "Core Module",
    description: "",
    version: "1.0.0",
    config: {},
    registry: { commands: [], interactionHandlers: [] },
    onLoad: vi.fn(),
    onInstall: vi.fn(),
    onUninstall: vi.fn(),
  },
}));
vi.mock("#core/config/services/config.service.js", () => ({
  default: {
    isConfigKey: vi.fn(),
    getConfigForModuleIn: vi.fn(),
    updateConfigForModuleIn: vi.fn(),
  },
}));
vi.mock("#core/config/config-edit.js", () => ({
  resolveConfigurableModule: vi.fn(),
  getConfigEntry: vi.fn(),
  refreshSourceConfigMessage: vi.fn(),
}));

const { registerScalarListEditorHandlers } =
  await import("./scalar-list-editor.js");
const { default: configService } =
  await import("#core/config/services/config.service.js");
const { resolveConfigurableModule, getConfigEntry } =
  await import("#core/config/config-edit.js");

const isConfigKey = vi.mocked(configService.isConfigKey);
const getConfig = vi.mocked(configService.getConfigForModuleIn);
const updateConfig = vi.mocked(configService.updateConfigForModuleIn);
const resolveModule = vi.mocked(resolveConfigurableModule);
const entry = vi.mocked(getConfigEntry);

const fakeModule = { id: "mod", name: "Mod" } as unknown as Module;

function handlers(): Record<string, Declared<InteractionHandler<never>>> {
  const registered: Declared<InteractionHandler<never>>[] = [];
  registerScalarListEditorHandlers({
    register: (h: Declared<InteractionHandler<never>>) => registered.push(h),
  } as unknown as Registry);

  return Object.fromEntries(registered.map((h) => [h.customId, h]));
}

function mockProvider(values: unknown[]) {
  return {
    get: () => values,
    t: (key: string) => key,
  } as never;
}

function currentValues(values: unknown[]) {
  getConfig.mockResolvedValue(mockProvider(values));
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveModule.mockReturnValue(fakeModule);
  isConfigKey.mockReturnValue(true);
  updateConfig.mockResolvedValue({ t: (key: string) => key } as never);
  entry.mockReturnValue({
    name: "Count",
    description: "",
    type: [ConfigType.NUMBER],
  });
});

describe("add-list-item-modal", () => {
  function fakeModal(value: string) {
    return {
      guildId: "guild-1",
      fields: { getTextInputValue: () => value },
      isFromMessage: () => true,
      update: vi.fn(),
      reply: vi.fn(),
    } as never;
  }

  it("declares that every list editor handler requires admin", () => {
    const all = handlers();
    expect(all["add-list-item"]!.access).toBe("admin");
    expect(all["add-list-item-modal"]!.access).toBe("admin");
    expect(all["remove-list-item"]!.access).toBe("admin");
    expect(all["toggle-list-item"]!.access).toBe("admin");
  });

  it("appends a parsed, validated value to the list", async () => {
    currentValues([1, 2]);
    const submit = handlers()["add-list-item-modal"]!;

    await submit.execute(
      fakeModal("3"),
      ["mod", "count", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      count: [1, 2, 3],
    });
  });

  it("turns the emoji shortcodes of a text item into emojis", async () => {
    entry.mockReturnValue({
      name: "Messages",
      description: "",
      type: [ConfigType.STRING],
    });
    currentValues([]);
    const submit = handlers()["add-list-item-modal"]!;

    await submit.execute(
      fakeModal("Joyeux anniversaire {user} ! :birthday:"),
      ["mod", "count", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      count: ["Joyeux anniversaire {user} ! 🎂"],
    });
  });

  it("rejects an invalid value without persisting", async () => {
    currentValues([1, 2]);
    const submit = handlers()["add-list-item-modal"]!;
    const interaction = fakeModal("abc");

    await submit.execute(
      interaction,
      ["mod", "count", "src"],
      undefined as never
    );

    expect(updateConfig).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalled();
  });
});

describe("emoji lists", () => {
  function fakeModal(value: string) {
    return {
      guildId: "guild-1",
      guild: {
        emojis: {
          fetch: async () =>
            new Map([
              [
                "123456789012345678",
                {
                  id: "123456789012345678",
                  name: "star",
                  animated: false,
                },
              ],
            ]),
        },
      },
      fields: { getTextInputValue: () => value },
      isFromMessage: () => true,
      update: vi.fn(),
      reply: vi.fn(),
    } as never;
  }

  beforeEach(() => {
    entry.mockReturnValue({
      name: "Emojis",
      description: "",
      type: [ConfigType.EMOJI],
    });
  });

  it("keeps a text item's shortcode the server's own emoji bears", async () => {
    entry.mockReturnValue({
      name: "Messages",
      description: "",
      type: [ConfigType.STRING],
    });
    currentValues([]);
    await handlers()["add-list-item-modal"]!.execute(
      fakeModal("Bravo :star: :tada:"),
      ["mod", "count", "src"],
      undefined as never
    );
    // :star: is the server's; a standard star must not replace it.
    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      count: ["Bravo :star: 🎉"],
    });
  });

  it("stores a server emoji typed by name as its full form", async () => {
    currentValues(["⭐"]);
    const submit = handlers()["add-list-item-modal"]!;

    await submit.execute(
      fakeModal(":star:"),
      ["mod", "emojis", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      emojis: ["⭐", "<:star:123456789012345678>"],
    });
  });

  it("rejects a value that is not an emoji", async () => {
    currentValues([]);
    const submit = handlers()["add-list-item-modal"]!;
    const interaction = fakeModal("nope nope");

    await submit.execute(
      interaction,
      ["mod", "emojis", "src"],
      undefined as never
    );

    expect(updateConfig).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "config.emoji.invalid" })
    );
  });
});

describe("remove-list-item", () => {
  function fakeButton() {
    return {
      guildId: "guild-1",
      update: vi.fn(),
      reply: vi.fn(),
    } as never;
  }

  it("removes the item at the given index", async () => {
    currentValues([10, 20, 30]);
    const remove = handlers()["remove-list-item"]!;

    await remove.execute(
      fakeButton(),
      ["mod", "count", "src", "1"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      count: [10, 30],
    });
  });

  it("leaves the list unchanged for an out-of-range index", async () => {
    currentValues([10, 20]);
    const remove = handlers()["remove-list-item"]!;

    await remove.execute(
      fakeButton(),
      ["mod", "count", "src", "5"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      count: [10, 20],
    });
  });
});

describe("boolean lists", () => {
  function fakeButton() {
    return {
      guildId: "guild-1",
      update: vi.fn(),
      reply: vi.fn(),
      showModal: vi.fn(),
    } as never;
  }

  beforeEach(() => {
    entry.mockReturnValue({
      name: "Flags",
      description: "",
      type: [ConfigType.BOOLEAN],
    });
  });

  it("adds a false entry directly without opening a modal", async () => {
    currentValues([true]);
    const interaction = fakeButton();
    const add = handlers()["add-list-item"]!;

    await add.execute(interaction, ["mod", "flags", "src"], undefined as never);

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      flags: [true, false],
    });
    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.update).toHaveBeenCalled();
  });

  it("flips the boolean at the given index", async () => {
    currentValues([true, false]);
    const toggle = handlers()["toggle-list-item"]!;

    await toggle.execute(
      fakeButton(),
      ["mod", "flags", "src", "0"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      flags: [false, false],
    });
  });
});
