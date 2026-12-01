import { DiscordAPIError, MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockModules } = vi.hoisted(() => ({ mockModules: [] as any[] }));
vi.mock("#core/runtime.js", () => ({ modules: mockModules, client: {} }));
vi.mock("#core/core.module.js", () => ({
  default: { id: "core", registry: { commands: [], interactionHandlers: [] } },
}));

const { getModuleStateIn, getConfigForModuleIn } = vi.hoisted(() => ({
  getModuleStateIn: vi.fn(),
  getConfigForModuleIn: vi.fn(),
}));
vi.mock("#core/guild-modules/services/module.service.js", () => ({
  default: { getModuleStateIn },
}));
vi.mock("#core/config/services/config.service.js", () => ({
  default: { getConfigForModuleIn },
}));

vi.mock("#lib/text/i18n.js", () => ({
  createT: () => (key: string) => key,
}));

const { default: listener } = await import("./interaction-create.listener.js");

function missingPermissions() {
  return new DiscordAPIError(
    { code: 50013, message: "Missing Permissions" },
    50013,
    403,
    "POST",
    "https://discord.com/api/v10/channels/1/messages",
    {}
  );
}

function fakeCommand(commandName: string, overrides: Record<string, any> = {}) {
  return {
    commandName,
    commandType: 1,
    guild: { id: "guild-1" },
    guildId: "guild-1",
    user: { id: "user-1" },
    isChatInputCommand: () => true,
    isContextMenuCommand: () => false,
    isAutocomplete: () => false,
    isMessageComponent: () => false,
    isModalSubmit: () => false,
    replied: false,
    deferred: false,
    reply: vi.fn(async () => ({})),
    followUp: vi.fn(async () => ({})),
    ...overrides,
  } as any;
}

function fakeAutocomplete(
  commandName: string,
  overrides: Record<string, any> = {}
) {
  return {
    commandName,
    guild: { id: "guild-1" },
    guildId: "guild-1",
    user: { id: "user-1" },
    isChatInputCommand: () => false,
    isContextMenuCommand: () => false,
    isAutocomplete: () => true,
    isMessageComponent: () => false,
    isModalSubmit: () => false,
    respond: vi.fn(async () => ({})),
    ...overrides,
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockModules.length = 0;
  getModuleStateIn.mockResolvedValue({ activated: true });
  getConfigForModuleIn.mockImplementation(async (module: { id: string }) => ({
    moduleId: module.id,
    t: (key: string) => key,
  }));
});

describe("handleComplete", () => {
  it("hands complete() the command module config, not the core one", async () => {
    const complete = vi.fn(async () => ({}));
    mockModules.push({
      id: "mod-a",
      registry: {
        commands: [{ data: { name: "hello" }, complete }],
        interactionHandlers: [],
      },
    });

    const interaction = fakeAutocomplete("hello");
    await listener.execute(interaction, undefined);

    expect(getConfigForModuleIn).toHaveBeenCalledWith(
      expect.objectContaining({ id: "mod-a" }),
      "guild-1"
    );
    expect(complete).toHaveBeenCalledOnce();
    expect(complete.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ moduleId: "mod-a" })
    );
  });

  it("answers [] when complete() throws", async () => {
    const complete = vi.fn(async () => {
      throw new Error("boom");
    });
    mockModules.push({
      id: "mod-a",
      registry: {
        commands: [{ data: { name: "hello" }, complete }],
        interactionHandlers: [],
      },
    });

    const interaction = fakeAutocomplete("hello");
    await expect(
      listener.execute(interaction, undefined)
    ).resolves.toBeUndefined();
    expect(interaction.respond).toHaveBeenCalledWith([]);
  });

  it("answers [] without running complete() for a disabled module", async () => {
    const complete = vi.fn(async () => ({}));
    mockModules.push({
      id: "mod-a",
      registry: {
        commands: [{ data: { name: "hello" }, complete }],
        interactionHandlers: [],
      },
    });
    getModuleStateIn.mockResolvedValue({ activated: false });

    const interaction = fakeAutocomplete("hello");
    await listener.execute(interaction, undefined);

    expect(complete).not.toHaveBeenCalled();
    expect(interaction.respond).toHaveBeenCalledWith([]);
  });

  it("answers [] without running complete() for a non-admin on an admin command", async () => {
    const complete = vi.fn(async () => ({}));
    mockModules.push({
      id: "mod-a",
      registry: {
        commands: [{ data: { name: "admin" }, requiresAdmin: true, complete }],
        interactionHandlers: [],
      },
    });

    const interaction = fakeAutocomplete("admin", {
      memberPermissions: { has: () => false },
    });
    await listener.execute(interaction, undefined);

    expect(complete).not.toHaveBeenCalled();
    expect(interaction.respond).toHaveBeenCalledWith([]);
    // A plain permission check, before the database: autocomplete fires on
    // every keystroke.
    expect(getModuleStateIn).not.toHaveBeenCalled();
  });

  it("runs complete() of an admin command for an admin", async () => {
    const complete = vi.fn(async () => ({}));
    mockModules.push({
      id: "mod-a",
      registry: {
        commands: [{ data: { name: "admin" }, requiresAdmin: true, complete }],
        interactionHandlers: [],
      },
    });

    const interaction = fakeAutocomplete("admin", {
      memberPermissions: { has: () => true },
    });
    await listener.execute(interaction, undefined);

    expect(complete).toHaveBeenCalledOnce();
  });
});

describe("handleCommand", () => {
  function pushCommand(command: any) {
    mockModules.push({
      id: "mod-a",
      registry: { commands: [command], interactionHandlers: [] },
    });
  }

  it("replies an error instead of crashing when execute() throws", async () => {
    pushCommand({
      data: { name: "boom" },
      execute: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    const interaction = fakeCommand("boom");
    await expect(
      listener.execute(interaction, undefined)
    ).resolves.toBeUndefined();

    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "command.failed" })
    );
  });

  it("tells the user a command of an unloaded module is unavailable", async () => {
    const t = vi.fn((key: string) => key);
    getConfigForModuleIn.mockResolvedValueOnce({ t });
    const interaction = fakeCommand("ghost");
    await listener.execute(interaction, undefined);

    expect(getConfigForModuleIn).toHaveBeenCalledWith(
      expect.objectContaining({ id: "core" }),
      "guild-1"
    );
    expect(t).toHaveBeenCalledWith("command.unavailable", {
      commandName: "ghost",
    });
    expect(interaction.reply).toHaveBeenCalledWith({
      content: "command.unavailable",
      flags: MessageFlags.Ephemeral,
    });
  });

  it("stays silent on an unknown command outside a guild", async () => {
    const interaction = fakeCommand("ghost", { guild: null, guildId: null });
    await listener.execute(interaction, undefined);

    expect(getConfigForModuleIn).not.toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("uses followUp when the interaction was already answered", async () => {
    pushCommand({
      data: { name: "boom" },
      execute: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    const interaction = fakeCommand("boom", { replied: true });
    await listener.execute(interaction, undefined);

    expect(interaction.reply).not.toHaveBeenCalled();
    expect(interaction.followUp).toHaveBeenCalledWith(
      expect.objectContaining({ content: "command.failed" })
    );
  });

  it("tells the user the bot lacks permissions when Discord refuses the action", async () => {
    pushCommand({
      data: { name: "boom" },
      execute: vi.fn(async () => {
        throw missingPermissions();
      }),
    });

    const interaction = fakeCommand("boom", { deferred: true });
    await listener.execute(interaction, undefined);

    expect(interaction.followUp).toHaveBeenCalledWith(
      expect.objectContaining({ content: "interaction.missingPermissions" })
    );
  });

  it("blocks non-admins from requiresAdmin commands", async () => {
    const execute = vi.fn(async () => ({}));
    pushCommand({ data: { name: "admin" }, requiresAdmin: true, execute });

    const interaction = fakeCommand("admin", {
      memberPermissions: { has: () => false },
    });
    await listener.execute(interaction, undefined);

    expect(execute).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "admin.noPermission" })
    );
  });

  it("runs requiresAdmin commands for admins", async () => {
    const execute = vi.fn(async () => ({}));
    pushCommand({ data: { name: "admin" }, requiresAdmin: true, execute });

    const interaction = fakeCommand("admin", {
      memberPermissions: { has: () => true },
    });
    await listener.execute(interaction, undefined);

    expect(execute).toHaveBeenCalledOnce();
  });

  it("ignores guild-less command interactions without touching the DB", async () => {
    const execute = vi.fn(async () => ({}));
    pushCommand({ data: { name: "hello" }, execute });

    const interaction = fakeCommand("hello", {
      guild: undefined,
      guildId: undefined,
    });
    await listener.execute(interaction, undefined);

    expect(execute).not.toHaveBeenCalled();
    expect(getConfigForModuleIn).not.toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("routes a message context menu to the command of that type, not a namesake", async () => {
    const slash = vi.fn(async () => ({}));
    const menu = vi.fn(async () => ({}));
    mockModules.push({
      id: "mod-a",
      registry: {
        commands: [
          { data: { name: "Report" }, execute: slash },
          { data: { name: "Report", type: 3 }, execute: menu },
        ],
        interactionHandlers: [],
      },
    });

    const interaction = fakeCommand("Report", {
      commandType: 3,
      isChatInputCommand: () => false,
      isContextMenuCommand: () => true,
    });
    await listener.execute(interaction, undefined);

    expect(menu).toHaveBeenCalledOnce();
    expect(slash).not.toHaveBeenCalled();
  });
});

describe("component interactions", () => {
  function pushHandler(handler: any) {
    mockModules.push({
      id: "mod-a",
      registry: { commands: [], interactionHandlers: [handler] },
    });
  }

  function fakeButton(customId: string, overrides: Record<string, any> = {}) {
    return {
      customId,
      guild: { id: "guild-1" },
      guildId: "guild-1",
      user: { id: "user-1" },
      isChatInputCommand: () => false,
      isContextMenuCommand: () => false,
      isAutocomplete: () => false,
      isMessageComponent: () => true,
      isModalSubmit: () => false,
      replied: false,
      deferred: false,
      reply: vi.fn(async () => ({})),
      followUp: vi.fn(async () => ({})),
      ...overrides,
    } as any;
  }

  it("tells the user a button whose handler no longer exists is unavailable", async () => {
    const t = vi.fn((key: string) => key);
    getConfigForModuleIn.mockResolvedValueOnce({ t });

    const interaction = fakeButton("gone:1");
    await listener.execute(interaction, undefined);

    expect(getConfigForModuleIn).toHaveBeenCalledWith(
      expect.objectContaining({ id: "core" }),
      "guild-1"
    );
    expect(interaction.reply).toHaveBeenCalledWith({
      content: "interaction.unavailable",
      flags: MessageFlags.Ephemeral,
    });
  });

  it("tells the user a button with an empty customId prefix is unavailable", async () => {
    const interaction = fakeButton(":1");
    await listener.execute(interaction, undefined);

    expect(interaction.reply).toHaveBeenCalledWith({
      content: "interaction.unavailable",
      flags: MessageFlags.Ephemeral,
    });
  });

  it("stays silent on an unknown button outside a guild", async () => {
    const interaction = fakeButton("gone", { guild: null, guildId: null });
    await listener.execute(interaction, undefined);

    expect(getConfigForModuleIn).not.toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("tells the user when the handler's module is disabled", async () => {
    const execute = vi.fn(async () => {});
    pushHandler({
      customId: "btn",
      access: "everyone",
      check: () => true,
      execute,
    });
    getModuleStateIn.mockResolvedValue({ activated: false });

    const interaction = fakeButton("btn:1");
    await listener.execute(interaction, undefined);

    expect(execute).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "interaction.moduleNotEnabled" })
    );
  });

  it("replies an error when the handler throws", async () => {
    pushHandler({
      customId: "btn",
      access: "everyone",
      check: () => true,
      execute: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    const interaction = fakeButton("btn", { deferred: true });
    await listener.execute(interaction, undefined);

    expect(interaction.followUp).toHaveBeenCalledWith(
      expect.objectContaining({ content: "interaction.failed" })
    );
  });

  it("tells the user the bot lacks permissions when the handler hits Missing Permissions", async () => {
    pushHandler({
      customId: "btn",
      access: "everyone",
      check: () => true,
      execute: vi.fn(async () => {
        throw missingPermissions();
      }),
    });

    const interaction = fakeButton("btn");
    await listener.execute(interaction, undefined);

    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "interaction.missingPermissions" })
    );
  });

  it("passes the customId arguments to the handler", async () => {
    const execute = vi.fn(async () => {});
    pushHandler({
      customId: "btn",
      access: "everyone",
      check: () => true,
      execute,
    });

    const interaction = fakeButton("btn:a:b");
    await listener.execute(interaction, undefined);

    expect(execute).toHaveBeenCalledWith(
      interaction,
      ["a", "b"],
      expect.anything()
    );
  });

  it("blocks a member lacking the handler's permissions", async () => {
    const execute = vi.fn(async () => {});
    pushHandler({
      customId: "btn",
      access: { permissions: 1n << 13n },
      check: () => true,
      execute,
    });
    const has = vi.fn(() => false);

    const interaction = fakeButton("btn", { memberPermissions: { has } });
    await listener.execute(interaction, undefined);

    expect(has).toHaveBeenCalledWith(1n << 13n);
    expect(execute).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "interaction.memberMissingPermissions",
      })
    );
  });

  it("runs the handler for a member holding its permissions", async () => {
    const execute = vi.fn(async () => {});
    pushHandler({
      customId: "btn",
      access: { permissions: 1n << 13n },
      check: () => true,
      execute,
    });

    const interaction = fakeButton("btn", {
      memberPermissions: { has: () => true },
    });
    await listener.execute(interaction, undefined);

    expect(execute).toHaveBeenCalledOnce();
  });
});

describe("dispatch failures", () => {
  it("answers the user when loading the config fails", async () => {
    mockModules.push({
      id: "mod-a",
      registry: {
        commands: [{ data: { name: "hello" }, execute: vi.fn() }],
        interactionHandlers: [],
      },
    });
    getConfigForModuleIn.mockRejectedValue(new Error("db down"));

    const interaction = fakeCommand("hello", {
      locale: "en-US",
      isRepliable: () => true,
    });
    await listener.execute(interaction, undefined);

    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "interaction.failed" })
    );
  });
});
