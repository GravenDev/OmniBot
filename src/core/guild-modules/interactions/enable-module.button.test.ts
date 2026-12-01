import { MessageFlags } from "discord.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";

const mocks = vi.hoisted(() => ({
  installModule: vi.fn(async (_module: unknown, _guild: unknown) => {}),
  modules: [{ id: "birthday", name: "Birthdays" }],
  modulesPanel: vi.fn(async (..._args: unknown[]) => "panel"),
}));
vi.mock("#core/runtime.js", () => ({ modules: mocks.modules }));
vi.mock("#core/guild-modules/module-installer.js", () => ({
  installModule: mocks.installModule,
}));
vi.mock("#core/guild-modules/panel.js", () => ({
  modulesPanel: mocks.modulesPanel,
}));
vi.mock("#core/core-t.js", () => ({
  getCoreT: async () => (key: string) => key,
}));
vi.mock("#core/error-message.js", () => ({
  errorMessageKey: (_err: unknown, fallback: string) => fallback,
}));

const { default: enableModuleButton } =
  await import("./enable-module.button.js");

function click() {
  const edit = vi.fn(async (_options: unknown) => ({}));
  const interaction = {
    guildId: "guild",
    guild: { id: "guild" },
    user: { id: "admin" },
    reply: vi.fn(async (_options: unknown) => ({})),
    followUp: vi.fn(async (_options: unknown) => ({})),
    deferUpdate: vi.fn(async () => ({ edit })),
  };
  return { interaction, edit };
}

beforeAll(() => {
  silenceLogs();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("enable-module", () => {
  it("installs the module, then redraws the panel around it", async () => {
    const { interaction, edit } = click();
    await enableModuleButton.execute(
      interaction as never,
      ["birthday"],
      {} as never
    );
    expect(mocks.installModule).toHaveBeenCalledWith(
      mocks.modules[0],
      interaction.guild
    );
    expect(mocks.modulesPanel).toHaveBeenCalledWith(
      "guild",
      expect.any(Function),
      "birthday"
    );
    expect(edit).toHaveBeenCalledWith({
      components: ["panel"],
      flags: MessageFlags.IsComponentsV2,
    });
  });

  it("tells the admin when the install fails, and leaves the panel as it was", async () => {
    mocks.installModule.mockRejectedValueOnce(new Error("missing permission"));
    const { interaction, edit } = click();
    await enableModuleButton.execute(
      interaction as never,
      ["birthday"],
      {} as never
    );
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: "interaction.failedEnable",
      flags: MessageFlags.Ephemeral,
    });
    expect(edit).not.toHaveBeenCalled();
  });

  it("installs nothing for an unknown module", async () => {
    const { interaction } = click();
    await enableModuleButton.execute(
      interaction as never,
      ["nope"],
      {} as never
    );
    expect(mocks.installModule).not.toHaveBeenCalled();
    expect(interaction.deferUpdate).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith({
      content: "interaction.moduleNotFound",
      flags: MessageFlags.Ephemeral,
    });
  });

  it("installs nothing when the button names no module", async () => {
    const { interaction } = click();
    await enableModuleButton.execute(interaction as never, [], {} as never);
    expect(mocks.installModule).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith({
      content: "interaction.unavailable",
      flags: MessageFlags.Ephemeral,
    });
  });
});
