import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  module: {
    id: "birthday",
    config: { channel: {}, role: {}, hour: {} } as Record<string, unknown>,
  } as { id: string; config: Record<string, unknown> } | undefined,
  set: new Set<string>(),
  stored: new Set(["channel", "role", "hour"]),
  replyWithCoreT: vi.fn(async () => {}),
  resetConfigForModuleIn: vi.fn(async () => {}),
  resetFieldsForModuleIn: vi.fn(async () => {}),
  refresh: vi.fn(async () => {}),
}));
vi.mock("#core/config/config-edit.js", () => ({
  resolveConfigurableModule: () => mocks.module,
  getConfigEntry: (_module: unknown, key: string) => ({ name: `Name ${key}` }),
  refreshSourceConfigMessageAtPage: mocks.refresh,
}));
vi.mock("#core/config/messages.js", () => ({
  isStoredConfigKey: (_module: unknown, key: string) => mocks.stored.has(key),
}));
vi.mock("#core/config/services/config.service.js", () => ({
  default: {
    getConfigForModuleIn: async () => ({
      t: (key: string) => key,
      isSet: (key: string) => mocks.set.has(key),
    }),
    resetConfigForModuleIn: mocks.resetConfigForModuleIn,
    resetFieldsForModuleIn: mocks.resetFieldsForModuleIn,
  },
}));
vi.mock("#core/core-t.js", () => ({
  getCoreT: async () => (key: string) => key,
  replyWithCoreT: mocks.replyWithCoreT,
}));

const { resetConfigButton, resetConfigSelect } =
  await import("./reset-config.js");

function click() {
  return {
    guildId: "guild",
    message: { id: "panel" },
    reply: vi.fn(async (_options: unknown) => ({})),
  };
}

function pick(values: string[]) {
  return {
    guildId: "guild",
    values,
    update: vi.fn(async (_options: unknown) => ({})),
  };
}

/** The select menu the button replied with, as Discord receives it. */
function menuOf(interaction: ReturnType<typeof click>) {
  const [options] = interaction.reply.mock.calls[0] as [
    { components: { toJSON(): unknown }[]; flags: number },
  ];
  const json = JSON.stringify(options.components[0]!.toJSON());
  return { json, flags: options.flags };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.set.clear();
  mocks.stored = new Set(["channel", "role", "hour"]);
  mocks.module = {
    id: "birthday",
    config: { channel: {}, role: {}, hour: {} },
  };
});

describe("reset-config button", () => {
  it("answers when the module is unknown", async () => {
    mocks.module = undefined;
    const interaction = click();
    await resetConfigButton.execute(
      interaction as never,
      ["nope", "0"],
      {} as never
    );
    expect(mocks.replyWithCoreT).toHaveBeenCalledWith(
      interaction,
      "interaction.moduleNotFound"
    );
  });

  it("says there is nothing to reset when no field is overridden", async () => {
    const interaction = click();
    await resetConfigButton.execute(
      interaction as never,
      ["birthday", "0"],
      {} as never
    );
    expect(interaction.reply).toHaveBeenCalledWith({
      content: "config.reset.nothing",
      flags: MessageFlags.Ephemeral,
    });
  });

  it("offers the overridden stored fields, and all of them, to the member alone", async () => {
    mocks.set = new Set(["channel", "hour"]);
    // A field shown but not stored (computed) is never offered.
    mocks.stored.delete("hour");
    const interaction = click();
    await resetConfigButton.execute(
      interaction as never,
      ["birthday", "2"],
      {} as never
    );
    const { json, flags } = menuOf(interaction);
    expect(json).toContain(
      '"custom_id":"reset-config-select:birthday:2:panel"'
    );
    expect(json).toContain('"value":"*all*"');
    expect(json).toContain('"value":"channel"');
    expect(json).not.toContain('"value":"hour"');
    expect(json).not.toContain('"value":"role"');
    expect(json).toContain('"max_values":2');
    expect(flags).toBe(MessageFlags.Ephemeral + MessageFlags.IsComponentsV2);
  });
});

describe("reset-config select", () => {
  it("resets every field when all is picked, then refreshes the panel's page", async () => {
    const interaction = pick(["*all*", "channel"]);
    await resetConfigSelect.execute(
      interaction as never,
      ["birthday", "2", "panel"],
      {} as never
    );
    expect(mocks.resetConfigForModuleIn).toHaveBeenCalledWith(
      mocks.module,
      "guild"
    );
    expect(mocks.resetFieldsForModuleIn).not.toHaveBeenCalled();
    expect(interaction.update).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledWith(
      interaction,
      mocks.module,
      "panel",
      2
    );
  });

  it("resets only the picked fields", async () => {
    const interaction = pick(["channel", "role"]);
    await resetConfigSelect.execute(
      interaction as never,
      ["birthday", "0", "panel"],
      {} as never
    );
    expect(mocks.resetFieldsForModuleIn).toHaveBeenCalledWith(
      mocks.module,
      "guild",
      ["channel", "role"]
    );
    expect(mocks.resetConfigForModuleIn).not.toHaveBeenCalled();
  });

  it("refreshes the first page when the page in the id is not a number", async () => {
    const interaction = pick(["channel"]);
    await resetConfigSelect.execute(
      interaction as never,
      ["birthday", "x", "panel"],
      {} as never
    );
    expect(mocks.refresh).toHaveBeenCalledWith(
      interaction,
      mocks.module,
      "panel",
      0
    );
  });

  it("resets nothing when the module is unknown", async () => {
    mocks.module = undefined;
    const interaction = pick(["*all*"]);
    await resetConfigSelect.execute(
      interaction as never,
      ["nope", "0", "panel"],
      {} as never
    );
    expect(mocks.resetConfigForModuleIn).not.toHaveBeenCalled();
    expect(mocks.replyWithCoreT).toHaveBeenCalledWith(
      interaction,
      "interaction.moduleNotFound"
    );
  });
});
