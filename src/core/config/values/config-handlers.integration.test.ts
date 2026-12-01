import type {
  AnySelectMenuInteraction,
  ButtonInteraction,
  ModalSubmitInteraction,
} from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConfigType,
  type ConfigProvider,
  type ConfigSchema,
} from "#lib/module/config.js";
import type { Declared } from "#lib/module/declared.js";
import type { InteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";

// Mock the persistence boundary so importing the handlers stays in memory.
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
    updateConfigForModuleIn: vi.fn(),
    getConfigForModuleIn: vi.fn(),
  },
}));
vi.mock("#core/config/config-edit.js", () => ({
  resolveConfigurableModule: vi.fn(),
  saveConfigValue: vi.fn(),
  getConfigEntry: vi.fn(),
  isListEntry: vi.fn(),
  refreshSourceConfigMessage: vi.fn(),
}));

const { default: configService } =
  await import("#core/config/services/config.service.js");
const {
  resolveConfigurableModule,
  saveConfigValue,
  isListEntry,
  getConfigEntry,
} = await import("#core/config/config-edit.js");
const { default: NumberConfigHandler } =
  await import("./number.config-handler.js");
const { default: StringConfigHandler } =
  await import("./string.config-handler.js");
const { default: DurationConfigHandler } =
  await import("./duration.config-handler.js");
const { default: UserConfigHandler } = await import("./user.config-handler.js");
const { default: EnumConfigHandler } = await import("./enum.config-handler.js");
const { default: EmojiConfigHandler } =
  await import("./emoji.config-handler.js");

const isConfigKey = vi.mocked(configService.isConfigKey);
const updateConfig = vi.mocked(configService.updateConfigForModuleIn);
const getConfig = vi.mocked(configService.getConfigForModuleIn);
const resolveModule = vi.mocked(resolveConfigurableModule);
const save = vi.mocked(saveConfigValue);
const isList = vi.mocked(isListEntry);
const configEntry = vi.mocked(getConfigEntry);

const fakeModule = {
  id: "mod",
  config: {
    capped: {
      name: "Capped",
      description: "",
      type: ConfigType.DURATION,
      max: 7200,
    },
  },
} as unknown as Module;

function mockConfigProvider(
  t?: (key: string, opts?: Record<string, unknown>) => string
): ConfigProvider<ConfigSchema> {
  return {
    get: vi.fn(),
    t: t ?? ((key: string) => key),
  } as unknown as ConfigProvider<ConfigSchema>;
}

/**
 * Drives a handler's `registerEditionInteractionHandlers` with a capturing
 * registry and returns the single interaction handler it registers.
 */
async function captureRegisteredHandler(handler: {
  registerEditionInteractionHandlers: (registry: Registry) => Promise<void>;
}) {
  const registered: Declared<InteractionHandler<never>>[] = [];
  await handler.registerEditionInteractionHandlers({
    register: (h: Declared<InteractionHandler<never>>) => registered.push(h),
  } as unknown as Registry);

  expect(registered).toHaveLength(1);
  return registered[0]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveModule.mockReturnValue(fakeModule);
  isConfigKey.mockReturnValue(true);
  save.mockResolvedValue([]);
  updateConfig.mockResolvedValue(mockConfigProvider());
  getConfig.mockResolvedValue(mockConfigProvider());
  isList.mockReturnValue(false);
});

describe("StringConfigHandler modal submit", () => {
  it("turns the emoji shortcodes Discord left as typed into emojis", async () => {
    // A modal does not convert them, unlike Discord's message box.
    const submit = await captureRegisteredHandler(new StringConfigHandler());
    const interaction = {
      guildId: "guild-1",
      fields: { getTextInputValue: () => "Bienvenue :wave: :inconnu:" },
      isFromMessage: () => true,
      update: vi.fn(),
      reply: vi.fn(),
    } as unknown as ModalSubmitInteraction;

    await submit.execute(interaction, ["mod", "welcome"], undefined as never);

    expect(save).toHaveBeenCalledWith(
      fakeModule,
      "guild-1",
      "welcome",
      "Bienvenue 👋 :inconnu:"
    );
  });
});

describe("NumberConfigHandler modal submit", () => {
  function fakeModalInteraction(value: string) {
    return {
      guildId: "guild-1",
      fields: { getTextInputValue: () => value },
      isFromMessage: () => true,
      update: vi.fn(),
      reply: vi.fn(),
    } as unknown as ModalSubmitInteraction;
  }

  it("declares that it requires admin", async () => {
    const submit = await captureRegisteredHandler(new NumberConfigHandler());
    expect(submit.access).toBe("admin");
  });

  it("rejects a non-numeric value without saving", async () => {
    const submit = await captureRegisteredHandler(new NumberConfigHandler());
    const interaction = fakeModalInteraction("abc");

    await submit.execute(interaction, ["mod", "count"], undefined as never);

    expect(save).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("config.number.invalid"),
      })
    );
  });

  it("saves a valid number coerced from the text input", async () => {
    const submit = await captureRegisteredHandler(new NumberConfigHandler());
    const interaction = fakeModalInteraction("42");

    await submit.execute(interaction, ["mod", "count"], undefined as never);

    expect(save).toHaveBeenCalledWith(fakeModule, "guild-1", "count", 42);
    expect(interaction.update).toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("saves the value 0 (not treated as missing)", async () => {
    const submit = await captureRegisteredHandler(new NumberConfigHandler());
    const interaction = fakeModalInteraction("0");

    await submit.execute(interaction, ["mod", "count"], undefined as never);

    expect(save).toHaveBeenCalledWith(fakeModule, "guild-1", "count", 0);
  });

  it("reports when the module/key cannot be resolved", async () => {
    resolveModule.mockReturnValue(undefined);
    const submit = await captureRegisteredHandler(new NumberConfigHandler());
    const interaction = fakeModalInteraction("42");

    await submit.execute(interaction, ["nope", "count"], undefined as never);

    expect(save).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("configOptionNotFound"),
      })
    );
  });
});

describe("DurationConfigHandler modal submit", () => {
  function fakeModalInteraction(value: string) {
    return {
      guildId: "guild-1",
      fields: { getTextInputValue: () => value },
      isFromMessage: () => true,
      update: vi.fn(),
      reply: vi.fn(),
    } as unknown as ModalSubmitInteraction;
  }

  it("declares that it requires admin", async () => {
    const submit = await captureRegisteredHandler(new DurationConfigHandler());
    expect(submit.access).toBe("admin");
  });

  it.each(["abc", "4", "0s", "-1h"])(
    "rejects %j without saving",
    async (value) => {
      const submit = await captureRegisteredHandler(
        new DurationConfigHandler()
      );
      const interaction = fakeModalInteraction(value);

      await submit.execute(interaction, ["mod", "delay"], undefined as never);

      expect(save).not.toHaveBeenCalled();
      expect(interaction.reply).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.stringContaining("config.duration.invalid"),
        })
      );
    }
  );

  it("saves the duration as a number of seconds", async () => {
    const submit = await captureRegisteredHandler(new DurationConfigHandler());
    const interaction = fakeModalInteraction("1h30m");

    await submit.execute(interaction, ["mod", "delay"], undefined as never);

    expect(save).toHaveBeenCalledWith(fakeModule, "guild-1", "delay", 5400);
    expect(interaction.update).toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("rejects a duration longer than the entry's maximum", async () => {
    const submit = await captureRegisteredHandler(new DurationConfigHandler());
    const interaction = fakeModalInteraction("3h");

    await submit.execute(interaction, ["mod", "capped"], undefined as never);

    expect(save).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("config.duration.tooLong"),
      })
    );
  });

  it("accepts a duration equal to the entry's maximum", async () => {
    const submit = await captureRegisteredHandler(new DurationConfigHandler());
    const interaction = fakeModalInteraction("2h");

    await submit.execute(interaction, ["mod", "capped"], undefined as never);

    expect(save).toHaveBeenCalledWith(fakeModule, "guild-1", "capped", 7200);
  });

  it("reports when the module/key cannot be resolved", async () => {
    resolveModule.mockReturnValue(undefined);
    const submit = await captureRegisteredHandler(new DurationConfigHandler());
    const interaction = fakeModalInteraction("4h");

    await submit.execute(interaction, ["nope", "delay"], undefined as never);

    expect(save).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("configOptionNotFound"),
      })
    );
  });
});

describe("EmojiConfigHandler modal submit", () => {
  const gdSignaler = {
    id: "111111111111111111",
    name: "gdSignaler",
    animated: false,
  };

  function fakeModalInteraction(typed: string) {
    return {
      guildId: "guild-1",
      guild: {
        emojis: {
          fetch: vi
            .fn()
            .mockResolvedValue(new Map([[gdSignaler.id, gdSignaler]])),
          cache: new Map(),
        },
      },
      fields: { getTextInputValue: () => typed },
      isFromMessage: () => true,
      update: vi.fn(),
      reply: vi.fn(),
    } as unknown as ModalSubmitInteraction;
  }

  async function submit(interaction: ModalSubmitInteraction) {
    const handler = await captureRegisteredHandler(new EmojiConfigHandler());
    await handler.execute(interaction, ["mod", "emoji"], undefined as never);
  }

  function expectRejectedWith(
    interaction: ModalSubmitInteraction,
    key: string
  ) {
    expect(save).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining(key) })
    );
  }

  it("declares that it requires admin", async () => {
    const handler = await captureRegisteredHandler(new EmojiConfigHandler());
    expect(handler.access).toBe("admin");
  });

  it("resolves a typed :name: against the guild's emojis", async () => {
    const interaction = fakeModalInteraction(":gdSignaler:");

    await submit(interaction);

    expect(save).toHaveBeenCalledWith(
      fakeModule,
      "guild-1",
      "emoji",
      "<:gdSignaler:111111111111111111>"
    );
  });

  it("saves a typed unicode emoji", async () => {
    const interaction = fakeModalInteraction("🚩");

    await submit(interaction);

    expect(save).toHaveBeenCalledWith(fakeModule, "guild-1", "emoji", "🚩");
  });

  it("rejects an unknown name without saving", async () => {
    const interaction = fakeModalInteraction(":nope:");

    await submit(interaction);

    expectRejectedWith(interaction, "config.emoji.invalid");
  });
});

describe("UserConfigHandler select submit", () => {
  function fakeSelectInteraction(values: string[]) {
    return {
      guildId: "guild-1",
      values,
      reply: vi.fn(),
      update: vi.fn(),
      isUserSelectMenu: () => true,
    } as unknown as AnySelectMenuInteraction;
  }

  it("registers under the set-user-config customId", async () => {
    const submit = await captureRegisteredHandler(new UserConfigHandler());
    expect(submit.customId).toBe("set-user-config");
  });

  it("only matches user select menus", async () => {
    const submit = await captureRegisteredHandler(new UserConfigHandler());

    expect(submit.check(fakeSelectInteraction([]), undefined as never)).toBe(
      true
    );
    expect(
      submit.check(
        { isUserSelectMenu: () => false } as never,
        undefined as never
      )
    ).toBe(false);
  });

  it("saves the selected id and updates the message in place", async () => {
    const submit = await captureRegisteredHandler(new UserConfigHandler());
    const interaction = fakeSelectInteraction(["123456789"]);

    await submit.execute(
      interaction,
      ["mod", "owner", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      owner: "123456789",
    });
    expect(interaction.update).toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("stores the full array for a list field", async () => {
    isList.mockReturnValue(true);
    const submit = await captureRegisteredHandler(new UserConfigHandler());
    const interaction = fakeSelectInteraction(["111", "222"]);

    await submit.execute(
      interaction,
      ["mod", "admins", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      admins: ["111", "222"],
    });
  });

  it("stores an empty array when a list selection is cleared", async () => {
    isList.mockReturnValue(true);
    const submit = await captureRegisteredHandler(new UserConfigHandler());
    const interaction = fakeSelectInteraction([]);

    await submit.execute(
      interaction,
      ["mod", "admins", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      admins: [],
    });
  });

  it("rejects a value that fails validation without saving", async () => {
    const submit = await captureRegisteredHandler(new UserConfigHandler());
    const interaction = fakeSelectInteraction(["not-an-id"]);

    await submit.execute(
      interaction,
      ["mod", "owner", "src"],
      undefined as never
    );

    expect(updateConfig).not.toHaveBeenCalled();
    expect(interaction.update).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalled();
  });

  it("declares that it requires admin", async () => {
    const submit = await captureRegisteredHandler(new UserConfigHandler());
    expect(submit.access).toBe("admin");
  });
});

describe("EnumConfigHandler select submit", () => {
  function fakeSelectInteraction(values: string[]) {
    return {
      guildId: "guild-1",
      values,
      reply: vi.fn(),
      update: vi.fn(),
      isStringSelectMenu: () => true,
    } as unknown as AnySelectMenuInteraction;
  }

  beforeEach(() => {
    // The handler reads the entry's declared options to validate the selection.
    configEntry.mockReturnValue({
      name: "Mode",
      description: "",
      type: ConfigType.ENUM,
      options: ["light", "dark"],
    });
  });

  it("registers under the set-enum-config customId, requiring admin", async () => {
    const submit = await captureRegisteredHandler(new EnumConfigHandler());
    expect(submit.customId).toBe("set-enum-config");
    expect(submit.access).toBe("admin");
  });

  it("only matches string select menus", async () => {
    const submit = await captureRegisteredHandler(new EnumConfigHandler());

    expect(submit.check(fakeSelectInteraction([]), undefined as never)).toBe(
      true
    );
    expect(
      submit.check(
        { isStringSelectMenu: () => false } as never,
        undefined as never
      )
    ).toBe(false);
  });

  it("saves the chosen option (single) and updates in place", async () => {
    const submit = await captureRegisteredHandler(new EnumConfigHandler());
    const interaction = fakeSelectInteraction(["dark"]);

    await submit.execute(
      interaction,
      ["mod", "mode", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      mode: "dark",
    });
    expect(interaction.update).toHaveBeenCalled();
  });

  it("stores the full array for a list field", async () => {
    isList.mockReturnValue(true);
    const submit = await captureRegisteredHandler(new EnumConfigHandler());
    const interaction = fakeSelectInteraction(["light", "dark"]);

    await submit.execute(
      interaction,
      ["mod", "modes", "src"],
      undefined as never
    );

    expect(updateConfig).toHaveBeenCalledWith(fakeModule, "guild-1", {
      modes: ["light", "dark"],
    });
  });

  it("rejects a value outside the declared options without saving", async () => {
    const submit = await captureRegisteredHandler(new EnumConfigHandler());
    const interaction = fakeSelectInteraction(["neon"]);

    await submit.execute(
      interaction,
      ["mod", "mode", "src"],
      undefined as never
    );

    expect(updateConfig).not.toHaveBeenCalled();
    expect(interaction.update).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalled();
  });

  it("refuses to open the editor when the enum declares no options", async () => {
    // An enum field with an empty options array would otherwise build an empty
    // select menu and crash; the handler must reply with a message instead.
    configEntry.mockReturnValue({
      name: "Mode",
      description: "",
      type: ConfigType.ENUM,
      options: [],
    });
    const handler = new EnumConfigHandler();
    const interaction = {
      reply: vi.fn(),
    } as unknown as ButtonInteraction;
    const config = {
      get: () => undefined,
      t: (key: string) => key,
    } as unknown as ConfigProvider<ConfigSchema>;

    await handler.replyToEditRequest(
      interaction,
      fakeModule,
      config,
      "mode",
      "src"
    );

    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("config.enum.noOptions"),
      })
    );
  });
});
