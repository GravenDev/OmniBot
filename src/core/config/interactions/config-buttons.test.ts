import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigType } from "#lib/module/config.js";

const mocks = vi.hoisted(() => ({
  module: { id: "birthday" } as { id: string } | undefined,
  isConfigKey: true,
  entry: { type: "BOOLEAN" } as { type: unknown; channelRecords?: true },
  values: {} as Record<string, unknown>,
  replyWithCoreT: vi.fn(async () => {}),
  updateConfigForModuleIn: vi.fn(
    async (_module: unknown, _guild: string, patch: Record<string, unknown>) =>
      ({ updated: patch }) as unknown
  ),
  configurationMessage: vi.fn((..._args: unknown[]) => ["panel"]),
  openChannelRecordsEditor: vi.fn(async () => {}),
  openScalarListEditor: vi.fn(async () => {}),
  replyToEditRequest: vi.fn(async () => {}),
}));
vi.mock("#core/config/config-edit.js", () => ({
  resolveConfigurableModule: () => mocks.module,
  getConfigEntry: () => mocks.entry,
  isScalarType: (type: string) =>
    ["STRING", "NUMBER", "BOOLEAN"].includes(type),
}));
vi.mock("#core/config/messages.js", () => ({
  configurationMessage: mocks.configurationMessage,
  configPageOfKey: () => 3,
}));
vi.mock("#core/config/services/config.service.js", () => ({
  default: {
    isConfigKey: () => mocks.isConfigKey,
    getConfigForModuleIn: async () => ({
      t: (key: string) => key,
      get: (key: string) => mocks.values[key],
    }),
    updateConfigForModuleIn: mocks.updateConfigForModuleIn,
  },
}));
vi.mock("#core/config/values/channel-records-editor.js", () => ({
  openChannelRecordsEditor: mocks.openChannelRecordsEditor,
}));
vi.mock("#core/config/values/scalar-list-editor.js", () => ({
  openScalarListEditor: mocks.openScalarListEditor,
}));
vi.mock("#core/config/values/config-handler-registry.js", () => ({
  default: new Proxy(
    {},
    { get: () => ({ replyToEditRequest: mocks.replyToEditRequest }) }
  ),
}));
vi.mock("#core/core-t.js", () => ({
  replyWithCoreT: mocks.replyWithCoreT,
}));
vi.mock("#lib/module/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/module/config.js")>()),
  isChannelRecordsEntry: (entry: { channelRecords?: true }) =>
    entry.channelRecords === true,
}));

const { default: configPage } = await import("./config-page.button.js");
const { default: toggleOption } = await import("./toggle-option.button.js");
const { default: configureModule } =
  await import("./configure-module.button.js");

function click() {
  return {
    guildId: "guild",
    message: { id: "panel" },
    reply: vi.fn(async (_options: unknown) => ({})),
    update: vi.fn(async (_options: unknown) => ({})),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.module = { id: "birthday" };
  mocks.isConfigKey = true;
  mocks.entry = { type: ConfigType.BOOLEAN };
  mocks.values = {};
});

describe("config-page", () => {
  it("redraws the panel in place at the asked page", async () => {
    const interaction = click();
    await configPage.execute(
      interaction as never,
      ["birthday", "2"],
      {} as never
    );
    expect(mocks.configurationMessage).toHaveBeenCalledWith(
      mocks.module,
      expect.anything(),
      2
    );
    expect(interaction.update).toHaveBeenCalledWith({
      components: ["panel"],
      flags: MessageFlags.IsComponentsV2,
    });
  });

  it("falls back to the first page when the page is not a whole number", async () => {
    const interaction = click();
    await configPage.execute(
      interaction as never,
      ["birthday", "1.5"],
      {} as never
    );
    expect(mocks.configurationMessage).toHaveBeenCalledWith(
      mocks.module,
      expect.anything(),
      0
    );
  });

  it("answers when the module is unknown", async () => {
    mocks.module = undefined;
    const interaction = click();
    await configPage.execute(interaction as never, ["nope", "0"], {} as never);
    expect(mocks.replyWithCoreT).toHaveBeenCalledWith(
      interaction,
      "config.notFound"
    );
    expect(interaction.update).not.toHaveBeenCalled();
  });
});

describe("toggle-option", () => {
  it("flips a boolean option and redraws the page holding it", async () => {
    mocks.values = { pings: true };
    const interaction = click();
    await toggleOption.execute(
      interaction as never,
      ["birthday", "pings"],
      {} as never
    );
    expect(mocks.updateConfigForModuleIn).toHaveBeenCalledWith(
      mocks.module,
      "guild",
      { pings: false }
    );
    expect(mocks.configurationMessage).toHaveBeenCalledWith(
      mocks.module,
      { updated: { pings: false } },
      3
    );
    expect(interaction.update).toHaveBeenCalledOnce();
  });

  it("changes nothing when the option is not a boolean", async () => {
    mocks.values = { hour: 9 };
    const interaction = click();
    await toggleOption.execute(
      interaction as never,
      ["birthday", "hour"],
      {} as never
    );
    expect(mocks.updateConfigForModuleIn).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith({
      content: "interaction.notBoolean",
      flags: MessageFlags.Ephemeral,
    });
  });

  it("answers when the option is unknown", async () => {
    mocks.isConfigKey = false;
    const interaction = click();
    await toggleOption.execute(
      interaction as never,
      ["birthday", "nope"],
      {} as never
    );
    expect(mocks.replyWithCoreT).toHaveBeenCalledWith(
      interaction,
      "interaction.configOptionNotFound"
    );
    expect(mocks.updateConfigForModuleIn).not.toHaveBeenCalled();
  });
});

describe("configure-module", () => {
  it("opens the channel records editor for a per-channel option", async () => {
    mocks.entry = { type: ConfigType.CHANNEL_RECORDS, channelRecords: true };
    const interaction = click();
    await configureModule.execute(
      interaction as never,
      ["birthday", "channels"],
      {} as never
    );
    expect(mocks.openChannelRecordsEditor).toHaveBeenCalledWith(
      interaction,
      mocks.module,
      "channels",
      "panel"
    );
    expect(mocks.replyToEditRequest).not.toHaveBeenCalled();
  });

  it("opens the list editor for a list of texts, numbers or booleans", async () => {
    mocks.entry = { type: [ConfigType.STRING] };
    mocks.values = { words: ["a", "b"] };
    const interaction = click();
    await configureModule.execute(
      interaction as never,
      ["birthday", "words"],
      {} as never
    );
    expect(mocks.openScalarListEditor).toHaveBeenCalledWith(
      interaction,
      mocks.module,
      "words",
      ["a", "b"],
      "panel"
    );
  });

  it("opens the list editor on an empty list when nothing is set yet", async () => {
    mocks.entry = { type: [ConfigType.NUMBER] };
    const interaction = click();
    await configureModule.execute(
      interaction as never,
      ["birthday", "numbers"],
      {} as never
    );
    expect(mocks.openScalarListEditor).toHaveBeenCalledWith(
      interaction,
      mocks.module,
      "numbers",
      [],
      "panel"
    );
  });

  it("hands any other option to its type's handler", async () => {
    mocks.entry = { type: [ConfigType.ROLE] };
    const interaction = click();
    await configureModule.execute(
      interaction as never,
      ["birthday", "roles"],
      {} as never
    );
    expect(mocks.openScalarListEditor).not.toHaveBeenCalled();
    expect(mocks.replyToEditRequest).toHaveBeenCalledWith(
      interaction,
      mocks.module,
      expect.anything(),
      "roles",
      "panel"
    );
  });

  it("answers when the option is unknown", async () => {
    mocks.isConfigKey = false;
    const interaction = click();
    await configureModule.execute(
      interaction as never,
      ["birthday", "nope"],
      {} as never
    );
    expect(mocks.replyWithCoreT).toHaveBeenCalledWith(
      interaction,
      "interaction.configOptionNotFound"
    );
  });
});
