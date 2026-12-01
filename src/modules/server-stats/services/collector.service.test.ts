import {
  ChannelType,
  PermissionFlagsBits,
  PermissionsBitField,
  type GuildMember,
  type Message,
  type MessageReaction,
  type User,
} from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigProvider } from "#lib/module/config.js";
import type { ServerStatsConfigSchema } from "#modules/server-stats/server-stats.config.js";

const store = vi.hoisted(() => ({
  recordMessage: vi.fn(async () => {}),
  recordReaction: vi.fn(async () => {}),
  recordMemberChange: vi.fn(async () => {}),
}));
vi.mock("./store.service.js", () => ({ default: store }));

const { default: collector } = await import("./collector.service.js");

const everyone = { id: "everyone" };

function fakeChannel(options: { public?: boolean; thread?: boolean } = {}) {
  return {
    id: options.thread ? "thread" : "200",
    parentId: options.thread ? "200" : null,
    parent: options.thread ? { parentId: null } : null,
    type: options.thread ? ChannelType.PublicThread : ChannelType.GuildText,
    guild: { roles: { everyone } },
    isThread: () => options.thread ?? false,
    permissionsFor: () =>
      new PermissionsBitField(
        options.public === false ? [] : [PermissionFlagsBits.ViewChannel]
      ),
  };
}

const config = {
  get: (key: string) => (key.startsWith("excluded") ? [] : false),
} as unknown as ConfigProvider<ServerStatsConfigSchema>;

function fakeMessage(
  options: {
    bot?: boolean;
    system?: boolean;
    channel?: ReturnType<typeof fakeChannel>;
    joinedAt?: Date;
  } = {}
) {
  return {
    author: { id: "user-1", bot: options.bot ?? false },
    system: options.system ?? false,
    guildId: "guild-1",
    createdAt: new Date("2026-10-13T22:30:00Z"),
    channel: options.channel ?? fakeChannel(),
    member: { joinedAt: options.joinedAt ?? new Date("2026-01-01T00:00:00Z") },
    inGuild: () => true,
  } as unknown as Message;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("collectMessage", () => {
  it("counts a member's message on the Paris day and hour", async () => {
    await collector.collectMessage(fakeMessage(), config);
    expect(store.recordMessage).toHaveBeenCalledWith(
      "guild-1",
      new Date("2026-10-14T00:00:00Z"),
      0,
      "200",
      "user-1",
      false
    );
  });

  it("flags a member who joined the same Paris day", async () => {
    await collector.collectMessage(
      fakeMessage({ joinedAt: new Date("2026-10-13T22:05:00Z") }),
      config
    );
    expect(store.recordMessage).toHaveBeenCalledWith(
      "guild-1",
      new Date("2026-10-14T00:00:00Z"),
      0,
      "200",
      "user-1",
      true
    );
  });

  it("does not flag a member who joined the evening before", async () => {
    await collector.collectMessage(
      fakeMessage({ joinedAt: new Date("2026-10-13T21:55:00Z") }),
      config
    );
    expect(store.recordMessage).toHaveBeenCalledWith(
      "guild-1",
      expect.any(Date),
      0,
      "200",
      "user-1",
      false
    );
  });

  it("counts a thread message under its parent channel", async () => {
    await collector.collectMessage(
      fakeMessage({ channel: fakeChannel({ thread: true }) }),
      config
    );
    expect(store.recordMessage).toHaveBeenCalledWith(
      "guild-1",
      expect.any(Date),
      0,
      "200",
      "user-1",
      false
    );
  });

  it("ignores bots, system messages and private channels", async () => {
    await collector.collectMessage(fakeMessage({ bot: true }), config);
    await collector.collectMessage(fakeMessage({ system: true }), config);
    await collector.collectMessage(
      fakeMessage({ channel: fakeChannel({ public: false }) }),
      config
    );
    expect(store.recordMessage).not.toHaveBeenCalled();
  });
});

describe("collectReaction", () => {
  const now = new Date("2026-10-13T12:00:00Z");

  function fakeReaction(
    channel = fakeChannel(),
    emoji: { id: string | null; name: string | null; animated?: boolean } = {
      id: null,
      name: "👍",
    }
  ) {
    return {
      emoji,
      message: { guildId: "guild-1", channel, inGuild: () => true },
    } as unknown as MessageReaction;
  }

  it("keys custom emojis by id so renaming them keeps one counter", async () => {
    const user = { partial: false, bot: false } as unknown as User;
    await collector.collectReaction(
      fakeReaction(fakeChannel(), { id: "123", name: "old", animated: true }),
      user,
      config,
      now
    );
    expect(store.recordReaction).toHaveBeenCalledWith(
      "guild-1",
      expect.any(Date),
      "<a:e:123>"
    );
  });

  it("counts a member's reaction", async () => {
    const user = { partial: false, bot: false } as unknown as User;
    await collector.collectReaction(fakeReaction(), user, config, now);
    expect(store.recordReaction).toHaveBeenCalledWith(
      "guild-1",
      new Date("2026-10-13T00:00:00Z"),
      "👍"
    );
  });

  it("fetches a partial user to know whether it is a bot", async () => {
    const human = {
      partial: true,
      fetch: async () => ({ bot: false }),
    } as unknown as User;
    const bot = {
      partial: true,
      fetch: async () => ({ bot: true }),
    } as unknown as User;
    await collector.collectReaction(fakeReaction(), bot, config, now);
    expect(store.recordReaction).not.toHaveBeenCalled();
    await collector.collectReaction(fakeReaction(), human, config, now);
    expect(store.recordReaction).toHaveBeenCalledOnce();
  });

  it("ignores reactions in a private channel", async () => {
    const user = { partial: false, bot: false } as unknown as User;
    await collector.collectReaction(
      fakeReaction(fakeChannel({ public: false })),
      user,
      config,
      now
    );
    expect(store.recordReaction).not.toHaveBeenCalled();
  });
});

describe("collectMemberChange", () => {
  const now = new Date("2026-10-13T12:00:00Z");

  it("counts humans joining or leaving", async () => {
    const member = {
      id: "user-1",
      user: { bot: false },
      guild: { id: "guild-1" },
    } as unknown as GuildMember;
    await collector.collectMemberChange(member, "leaves", now);
    expect(store.recordMemberChange).toHaveBeenCalledWith(
      "guild-1",
      new Date("2026-10-13T00:00:00Z"),
      "leaves"
    );
  });

  it("ignores bots", async () => {
    const bot = {
      user: { bot: true },
      guild: { id: "guild-1" },
    } as unknown as GuildMember;
    await collector.collectMemberChange(bot, "joins", now);
    expect(store.recordMemberChange).not.toHaveBeenCalled();
  });
});
