import {
  AttachmentBuilder,
  Collection,
  DiscordAPIError,
  MessageFlags,
  type Client,
  type GuildMember,
} from "discord.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigData } from "#lib/module/config.js";
import type { Module } from "#lib/module/module.js";
import {
  initTestI18n,
  makeTestConfig,
  messageText,
  silenceLogs,
} from "#lib/testing.js";
import en from "#modules/seniority/i18n/en.json" with { type: "json" };
import fr from "#modules/seniority/i18n/fr.json" with { type: "json" };
import {
  seniorityConfigSchema,
  type SeniorityConfigSchema,
} from "#modules/seniority/seniority.config.js";

const state = vi.hoisted(() => ({ lastDay: vi.fn(), claimDay: vi.fn() }));
vi.mock("./state.service.js", () => ({ default: state }));
const recomputed = vi.hoisted(() => ({
  ofGuild: vi.fn(async () => new Map<string, Date>()),
}));
vi.mock("./overrides.service.js", () => ({ default: recomputed }));

const getConfigForModuleIn = vi.hoisted(() => vi.fn());
vi.mock("#core/config/services/config.service.js", () => ({
  default: { getConfigForModuleIn },
}));
vi.mock("#core/guild-modules/services/module.service.js", () => ({
  default: { getActivatedGuildIds: async () => ["guild-1"] },
}));
vi.mock("#core/pings/services/mention.service.js", () => ({
  default: {
    mentionable: async (_guildId: string, ids: string[]) =>
      ids.filter((id) => id !== "quiet"),
  },
}));

const cards = vi.hoisted(() => ({
  seniorityCard: vi.fn(),
  serverCard: vi.fn(),
}));
vi.mock("#modules/seniority/cards.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#modules/seniority/cards.js")>()),
  ...cards,
}));

const portraits = vi.hoisted(() => ({
  ofMembers: vi.fn(async (members: { id: string }[]) =>
    members.map(({ id }) => `portrait of ${id}`)
  ),
  serverIcon: vi.fn(async () => "server icon"),
}));
vi.mock("./portraits.service.js", () => ({ default: portraits }));

const { default: daily } = await import("./daily.service.js");

const module = { id: "seniority" } as unknown as Module<SeniorityConfigSchema>;

function member(id: string, joinedAt: string, bot = false) {
  return {
    id,
    displayName: id,
    joinedAt: new Date(joinedAt),
    user: { bot },
  } as unknown as GuildMember;
}

function setup(values: Partial<ConfigData<SeniorityConfigSchema>> = {}) {
  const send = vi.fn(async () => ({}));
  const channel = { id: "chan", isSendable: () => true, send };
  getConfigForModuleIn.mockResolvedValue(
    makeTestConfig(
      "seniority",
      seniorityConfigSchema,
      { channel, ...values } as Partial<ConfigData<SeniorityConfigSchema>>,
      "fr"
    )
  );
  const members = new Collection<string, GuildMember>([
    ["alice", member("alice", "2023-10-16T08:00:00Z")],
    ["bob", member("bob", "2025-10-16T08:00:00Z")],
    ["quiet", member("quiet", "2025-10-16T08:00:00Z")],
    ["recent", member("recent", "2026-01-01T08:00:00Z")],
    ["bot", member("bot", "2020-10-16T08:00:00Z", true)],
  ]);
  const guild = {
    id: "guild-1",
    available: true,
    createdAt: new Date("2021-10-16T10:00:00Z"),
    memberCount: 5,
    members: { cache: members, fetch: vi.fn(async () => members) },
  };
  const client = {
    guilds: {
      cache: new Collection([["guild-1", guild]]),
      fetch: vi.fn(async () => guild),
    },
  } as unknown as Client<true>;
  return { client, send, members, guild };
}

function sent(send: ReturnType<typeof vi.fn>) {
  return send.mock.calls.map(
    (call) =>
      (
        call as unknown as [
          {
            content?: string;
            files?: unknown[];
            components?: unknown[];
            flags?: number;
            allowedMentions: { users: string[] };
          },
        ]
      )[0]
  );
}

const memberCard = new AttachmentBuilder(Buffer.from("m"), {
  name: "seniority.webp",
  description: "Ancienneté du jour",
});
const serverCard = new AttachmentBuilder(Buffer.from("s"), {
  name: "server.webp",
});

// The server's card as text: the same facts, alice the longest-standing.
const SERVER_TEXT = [
  "🎂 **Le serveur fête ses 5 ans aujourd'hui !**",
  "Créé le 16 octobre 2021 · 5 membres",
  "Plus ancienne présence : alice, depuis le 16 octobre 2023",
].join("\n");

// 16 October 2026, 09:00 in Paris.
const NINE_IN_PARIS = new Date("2026-10-16T07:00:00Z");

beforeAll(async () => {
  silenceLogs();
  await initTestI18n("seniority", { en, fr });
});

beforeEach(() => {
  vi.clearAllMocks();
  state.lastDay.mockResolvedValue("2026-10-15");
  state.claimDay.mockResolvedValue(undefined);
  cards.seniorityCard.mockResolvedValue(memberCard);
  cards.serverCard.mockResolvedValue(serverCard);
});

describe("runGuildDay", () => {
  it("puts a recomputed member under the years of their first message", async () => {
    // Bob's first message is from 2020: six years, not one.
    recomputed.ofGuild.mockResolvedValueOnce(
      new Map([["bob", new Date("2020-10-16T08:00:00Z")]])
    );
    const { client, send } = setup({ serverAnniversary: false });
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    const [first] = sent(send);
    expect(messageText(first!)).toBe(
      "🎉 **Ancienneté sur le serveur**\n**6 ans** · <@bob>\n**3 ans** · <@alice>\n**1 an** · <@quiet>"
    );
    // The card shows the same years as the lines.
    const [, celebrated] = cards.seniorityCard.mock.calls[0]!;
    expect(
      (celebrated as { member: GuildMember; years: number }[]).map(
        ({ member, years }) => [member.id, years]
      )
    ).toEqual([
      ["bob", 6],
      ["alice", 3],
      ["quiet", 1],
    ]);
  });

  it("posts the member anniversaries, then the server's", async () => {
    const { client, send } = setup();
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);

    const [members, server] = sent(send);
    // The heading, the card full width, then the groups: mentions without a
    // push notification.
    expect(messageText(members!)).toBe(
      "🎉 **Ancienneté sur le serveur**\n**3 ans** · <@alice>\n**1 an** · <@bob> <@quiet>"
    );
    expect(members!.files).toEqual([memberCard]);
    expect(members!.flags).toBe(
      MessageFlags.IsComponentsV2 | MessageFlags.SuppressNotifications
    );
    expect(members!.allowedMentions).toEqual({ users: ["alice", "bob"] });
    expect(messageText(server!)).toBe("🎂 Le serveur fête ses 5 ans !");
    expect(server!.files).toEqual([serverCard]);
    expect(server!.flags).toBe(MessageFlags.IsComponentsV2);
    expect(server!.allowedMentions).toEqual({ users: [] });
    // The members celebrated today, longest-standing first.
    const [, celebrated, day] = cards.seniorityCard.mock.calls[0]!;
    expect(
      (celebrated as { member: GuildMember }[]).map(({ member }) => member.id)
    ).toEqual(["alice", "bob", "quiet"]);
    expect(day).toMatchObject({ year: 2026, month: 10, day: 16 });
    // Their portraits, in the same order; the server's icon on its card.
    expect(cards.seniorityCard.mock.calls[0]![3]).toEqual([
      "portrait of alice",
      "portrait of bob",
      "portrait of quiet",
    ]);
    expect(cards.serverCard.mock.calls[0]![4]).toBe("server icon");
    expect(state.claimDay).toHaveBeenCalledWith("guild-1", "2026-10-16");
  });

  it("falls back to the text announcements when a card cannot be drawn", async () => {
    const { client, send } = setup();
    cards.seniorityCard.mockRejectedValue(new Error("canvas"));
    cards.serverCard.mockRejectedValue(new Error("canvas"));
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);

    const [members, server] = sent(send);
    expect(messageText(members!)).toBe(
      "🎉 **Ancienneté sur le serveur**\n**3 ans** · <@alice>\n**1 an** · <@bob> <@quiet>"
    );
    expect(members!).not.toHaveProperty("files");
    expect(members!.flags).toBe(
      MessageFlags.IsComponentsV2 | MessageFlags.SuppressNotifications
    );
    expect(members!.allowedMentions).toEqual({ users: ["alice", "bob"] });
    expect(server).toEqual({
      content: SERVER_TEXT,
      allowedMentions: { users: [] },
    });
  });

  it("falls back to the text announcements when Discord refuses the images", async () => {
    const { client, send } = setup();
    const refused = new DiscordAPIError(
      { code: 50013, message: "Missing Permissions" },
      50013,
      403,
      "POST",
      "/channels/chan/messages",
      {}
    );
    // Refuses every message with an image, as without Attach Files.
    send.mockImplementation(async (message: { files?: unknown[] }) => {
      if (message.files) {
        throw refused;
      }
      return {};
    });
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);

    expect(sent(send).map(messageText)).toEqual([
      "🎉 **Ancienneté sur le serveur**\n**3 ans** · <@alice>\n**1 an** · <@bob> <@quiet>",
      "🎉 **Ancienneté sur le serveur**\n**3 ans** · <@alice>\n**1 an** · <@bob> <@quiet>",
      "🎂 Le serveur fête ses 5 ans !",
      SERVER_TEXT,
    ]);
  });

  it("can announce one without the other", async () => {
    const { client, send } = setup({ memberAnniversaries: false });
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    expect(sent(send).map(messageText)).toEqual([
      "🎂 Le serveur fête ses 5 ans !",
    ]);
  });

  it("posts the server's anniversary in its own channel when one is set", async () => {
    const serverSend = vi.fn(async () => ({}));
    const serverChannel = {
      id: "party",
      isSendable: () => true,
      send: serverSend,
    };
    const { client, send } = setup({ serverChannel } as Partial<
      ConfigData<SeniorityConfigSchema>
    >);
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    expect(sent(send).map(messageText)).toEqual([
      "🎉 **Ancienneté sur le serveur**\n**3 ans** · <@alice>\n**1 an** · <@bob> <@quiet>",
    ]);
    expect(sent(serverSend).map(messageText)).toEqual([
      "🎂 Le serveur fête ses 5 ans !",
    ]);
  });

  it("posts the server's anniversary in its own channel without an announcement channel", async () => {
    const serverSend = vi.fn(async () => ({}));
    const serverChannel = {
      id: "party",
      isSendable: () => true,
      send: serverSend,
    };
    const { client, send } = setup({ channel: null, serverChannel } as Partial<
      ConfigData<SeniorityConfigSchema>
    >);
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    expect(send).not.toHaveBeenCalled();
    expect(sent(serverSend).map(messageText)).toEqual([
      "🎂 Le serveur fête ses 5 ans !",
    ]);
  });

  it("fetches no members for the member anniversaries without a channel to post them", async () => {
    const { client, guild } = setup({ channel: undefined } as Partial<
      ConfigData<SeniorityConfigSchema>
    >);
    await daily.runGuildDay(
      client,
      module,
      "guild-1",
      new Date("2026-10-17T07:00:00Z")
    );
    expect(guild.members.fetch).not.toHaveBeenCalled();
    expect(cards.seniorityCard).not.toHaveBeenCalled();
  });

  it("fetches no members on the server's anniversary without a channel for anything", async () => {
    const { client, guild, send } = setup({ channel: undefined } as Partial<
      ConfigData<SeniorityConfigSchema>
    >);
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    expect(guild.members.fetch).not.toHaveBeenCalled();
    expect(cards.serverCard).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("fetches no members when the bot cannot post in the channel", async () => {
    const { client, guild, send } = setup({
      channel: { id: "voice", isSendable: () => false, send: vi.fn() },
    } as unknown as Partial<ConfigData<SeniorityConfigSchema>>);
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    expect(guild.members.fetch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("fetches no members when there is nothing to announce", async () => {
    const { client, send, guild } = setup({ memberAnniversaries: false });
    await daily.runGuildDay(
      client,
      module,
      "guild-1",
      new Date("2026-10-17T07:00:00Z")
    );
    expect(guild.members.fetch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(state.claimDay).toHaveBeenCalledWith("guild-1", "2026-10-17");
  });

  it("runs once per local day", async () => {
    state.lastDay.mockResolvedValue("2026-10-16");
    const { client, send } = setup();
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    expect(state.claimDay).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves the day unclaimed when the members cannot be fetched", async () => {
    const { client, guild, send } = setup();
    guild.members.fetch.mockRejectedValue(new Error("timeout"));
    await expect(
      daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS)
    ).rejects.toThrow("timeout");
    expect(state.claimDay).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("still posts the server's anniversary when the members' fails", async () => {
    const { client, send } = setup();
    send.mockRejectedValueOnce(new Error("refused"));
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("allows in each message the mentions of its own members only", async () => {
    const { client, members, send } = setup({ serverAnniversary: false });
    for (let index = 0; index < 150; index++) {
      const id = `member-${index}`;
      members.set(id, member(id, "2024-10-16T08:00:00Z"));
    }
    await daily.runGuildDay(client, module, "guild-1", NINE_IN_PARIS);

    const messages = sent(send);
    expect(messages.length).toBeGreaterThan(1);
    // The image goes with the first message only.
    expect(messages.filter(({ files }) => files)).toHaveLength(1);
    expect(messages[0]!.files).toBeDefined();
    for (const message of messages) {
      // Every message mentions without a push notification, not the first only.
      expect(message.flags).toBe(
        MessageFlags.IsComponentsV2 | MessageFlags.SuppressNotifications
      );
      expect(message.allowedMentions.users.length).toBeLessThanOrEqual(100);
      for (const id of message.allowedMentions.users) {
        expect(messageText(message)).toContain(`<@${id}>`);
      }
    }
    // The 150, alice and bob; "quiet" turned their mentions off.
    expect(
      messages.flatMap(({ allowedMentions }) => allowedMentions.users)
    ).toHaveLength(152);
  });
});

describe("runAllGuildDays", () => {
  it("skips a guild the bot left", async () => {
    const { client, send } = setup();
    client.guilds.cache.clear();
    await daily.runAllGuildDays(client, module, NINE_IN_PARIS);
    expect(getConfigForModuleIn).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("runs the day of each guild the bot is on", async () => {
    const { client, send } = setup();
    await daily.runAllGuildDays(client, module, NINE_IN_PARIS);
    expect(state.claimDay).toHaveBeenCalledWith("guild-1", "2026-10-16");
    expect(send).toHaveBeenCalled();
  });
});
