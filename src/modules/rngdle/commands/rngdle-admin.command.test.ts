import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import type { ConfigProvider } from "#lib/module/config.js";
import type { RngdleConfigSchema } from "#modules/rngdle/rngdle.config.js";

const order = vi.hoisted(() => [] as string[]);
const linkAccount = vi.hoisted(() => vi.fn());

vi.mock("#lib/runtime/logger.js", () => {
  const logger = { info: vi.fn(), warn: vi.fn() };
  return { loggerMaker: () => logger };
});
vi.mock("#modules/rngdle/services/store.service.js", () => ({
  default: {
    unregister: async () => {
      order.push("unregister");
      return true;
    },
  },
}));
const syncGuild = vi.hoisted(() => vi.fn());
const FullSyncCooldownError = vi.hoisted(
  () =>
    class extends Error {
      constructor(readonly retryAt: Date) {
        super("cooldown");
      }
    }
);
vi.mock("#modules/rngdle/services/sync.service.js", () => ({
  default: {
    exclusive: async (_guildId: string, task: () => Promise<unknown>) => {
      order.push("queue");
      return task();
    },
    syncGuild,
  },
  FullSyncCooldownError,
}));
vi.mock("#modules/rngdle/services/linking.service.js", () => ({
  default: { linkAccount },
}));

const { default: command } = await import("./rngdle-admin.command.js");

describe("/rngdle-admin delete", () => {
  it("defers the reply before waiting for the guild's sync queue", async () => {
    const interaction = {
      guildId: "guild",
      inGuild: () => true,
      user: { id: "admin" },
      options: {
        getSubcommand: () => "delete",
        getUser: () => ({ id: "member" }),
      },
      deferReply: vi.fn(async () => order.push("defer")),
      editReply: vi.fn(async () => order.push("edit")),
      reply: vi.fn(),
    };
    const config = {
      t: (key: string) => key,
    } as unknown as ConfigProvider<RngdleConfigSchema>;

    await command.execute(
      interaction as unknown as ChatInputCommandInteraction,
      config
    );

    expect(order).toEqual(["defer", "queue", "unregister", "edit"]);
    expect(interaction.reply).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "admin.delete.done" })
    );
  });
});

describe("/rngdle-admin register", () => {
  const config = {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  } as unknown as ConfigProvider<RngdleConfigSchema>;

  function registerInteraction(username = " Alice ") {
    return {
      guildId: "guild",
      inGuild: () => true,
      user: { id: "admin" },
      options: {
        getSubcommand: () => "register",
        getUser: () => ({ id: "member" }),
        getString: () => username,
      },
      deferReply: vi.fn(),
      editReply: vi.fn(),
      reply: vi.fn(),
    };
  }

  it.each([
    [
      { kind: "created", count: 4 },
      {
        content:
          'admin.register.created {"user":"<@member>","username":"Alice","count":4}',
        allowedMentions: { parse: [] },
      },
    ],
    [
      { kind: "conflict", userId: "holder" },
      {
        content:
          'admin.register.conflict {"username":"Alice","user":"<@holder>"}',
        allowedMentions: { parse: [] },
      },
    ],
    [{ kind: "notFound" }, 'admin.register.notFound {"username":"Alice"}'],
    [
      { kind: "unreachable" },
      'admin.register.unreachable {"username":"Alice"}',
    ],
  ])(
    "links the member through the linking service (%o)",
    async (outcome, reply) => {
      linkAccount.mockResolvedValue(outcome);
      const interaction = registerInteraction();

      await command.execute(
        interaction as unknown as ChatInputCommandInteraction,
        config
      );

      expect(linkAccount).toHaveBeenCalledWith("guild", "member", "Alice");
      expect(interaction.editReply).toHaveBeenCalledWith(reply);
    }
  );

  it("refuses a blank username without calling rngdle.com", async () => {
    linkAccount.mockClear();
    const interaction = registerInteraction("   ");

    await command.execute(
      interaction as unknown as ChatInputCommandInteraction,
      config
    );

    expect(linkAccount).not.toHaveBeenCalled();
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith({
      content: 'admin.register.notFound {"username":""}',
      flags: MessageFlags.Ephemeral,
    });
  });
});

describe("/rngdle-admin access", () => {
  it("is checked by the command dispatcher, before anything runs", () => {
    expect(command.requiresAdmin).toBe(true);
  });
});

describe("/rngdle-admin refresh", () => {
  it("rounds the end of the full-sync cooldown up to the next second", async () => {
    syncGuild.mockRejectedValue(
      new FullSyncCooldownError(new Date(1_792_717_793_001))
    );
    const interaction = {
      guildId: "guild",
      inGuild: () => true,
      user: { id: "admin" },
      options: {
        getSubcommand: () => "refresh",
        getBoolean: () => true,
      },
      deferReply: vi.fn(),
      editReply: vi.fn(),
    };

    await command.execute(
      interaction as unknown as ChatInputCommandInteraction,
      {
        t: (key: string, options?: Record<string, unknown>) =>
          `${key} ${JSON.stringify(options)}`,
      } as unknown as ConfigProvider<RngdleConfigSchema>
    );

    expect(interaction.editReply).toHaveBeenCalledWith(
      'admin.refresh.cooldown {"time":"<t:1792717794:R>"}'
    );
  });
});
