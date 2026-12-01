import {
  AttachmentBuilder,
  GuildMember,
  type ChatInputCommandInteraction,
} from "discord.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StatCard } from "#lib/images/stat-card.js";
import type { ConfigProvider } from "#lib/module/config.js";
import { initTestI18n, makeTestConfig } from "#lib/testing.js";
import {
  type FourHourGameConfigSchema,
  fourHourGameConfigSchema,
} from "#modules/four-hour-game/four-hour-game.config.js";
import en from "#modules/four-hour-game/i18n/en.json" with { type: "json" };
import fr from "#modules/four-hour-game/i18n/fr.json" with { type: "json" };
import type { PlayerProfile } from "#modules/four-hour-game/services/four-hour-game.service.js";

const getProfile = vi.hoisted(() => vi.fn());
const getRevision = vi.hoisted(() => vi.fn());
const getLeaderboard = vi.hoisted(() => vi.fn());
const getDailyStandings = vi.hoisted(() => vi.fn());
const getRank = vi.hoisted(() => vi.fn());
const getScore = vi.hoisted(() => vi.fn());
const countPlayers = vi.hoisted(() => vi.fn());
vi.mock("#modules/four-hour-game/services/four-hour-game.service.js", () => ({
  default: {
    getProfile,
    getRevision,
    getLeaderboard,
    getDailyStandings,
    getRank,
    getScore,
    countPlayers,
  },
}));

const resolvePlayers = vi.hoisted(() => vi.fn());
vi.mock("#lib/discord/players.js", () => ({ resolvePlayers }));

const renderLeaderboard = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => Buffer.from("png"))
);
vi.mock("#modules/four-hour-game/rendering/leaderboard-image.js", () => ({
  renderLeaderboard,
}));

const renderStatCard = vi.hoisted(() => vi.fn());
vi.mock("#lib/images/stat-card.js", () => ({ renderStatCard }));

const fetchAvatar = vi.hoisted(() => vi.fn());
const fetchImage = vi.hoisted(() => vi.fn());
vi.mock("#lib/images/imaging.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/images/imaging.js")>()),
  fetchAvatar,
  fetchImage,
}));

const { default: command } = await import("./jd4h.command.js");

// The avatar shown on the card: the server member's, else the account's.
const fetchedAvatarUrl = () =>
  (
    fetchAvatar.mock.calls[0]![0] as { displayAvatarURL(): string }
  ).displayAvatarURL();

const PNG = Buffer.from("png");

const profile: PlayerProfile = {
  score: 42,
  rank: 3,
  total: 17,
  monthPoints: 5,
  bestHoldSeconds: 4 * 3600 + 12 * 60,
  currentStreak: 2,
  bestStreak: 6,
  lastPointAt: new Date("2026-10-03T22:30:00Z"),
  dailyPoints: 7,
  dailyRank: { rank: 2, total: 9 },
};

let revision = 0;

beforeAll(async () => {
  await initTestI18n("four-hour-game", { en, fr });
});

beforeEach(() => {
  getProfile.mockReset();
  getRevision.mockReset().mockReturnValue(++revision);
  renderStatCard.mockReset().mockResolvedValue(PNG);
  fetchAvatar.mockReset().mockResolvedValue(null);
  fetchImage.mockReset().mockResolvedValue(null);
});

const keyConfig = {
  locale: "en",
  t: (key: string) => key,
} as unknown as ConfigProvider<FourHourGameConfigSchema>;

let guild = 0;

function leaderboardInteraction(type: string | null = null) {
  return {
    guildId: `guild-${++guild}`,
    guild: { iconURL: () => "https://cdn/icon.png" },
    client: { id: "client" },
    user: { id: "caller" },
    inGuild: () => true,
    options: { getSubcommand: () => "leaderboard", getString: () => type },
    deferReply: vi.fn(async () => {}),
    editReply: vi.fn(async () => {}),
  } as unknown as ChatInputCommandInteraction & {
    editReply: ReturnType<typeof vi.fn>;
  };
}

describe("/jd4h leaderboard", () => {
  beforeEach(() => {
    renderLeaderboard.mockClear();
    getRank.mockReset().mockResolvedValue(null);
    getScore.mockReset().mockResolvedValue(null);
    countPlayers.mockReset().mockResolvedValue(3);
  });

  const drawn = () =>
    renderLeaderboard.mock.calls[0]![0] as {
      rows: unknown[];
      callerRank?: number;
      caller?: unknown;
    };

  it("highlights the caller's row when they are on the card", async () => {
    getLeaderboard.mockResolvedValue([
      { rank: 1, userId: "alice", score: 12 },
      { rank: 2, userId: "caller", score: 8 },
    ]);
    getRank.mockResolvedValue({ rank: 2, total: 2 });
    getScore.mockResolvedValue(8);
    resolvePlayers.mockResolvedValue(
      new Map([
        ["alice", { name: "Alice", avatar: null }],
        ["caller", { name: "Me", avatar: null }],
      ])
    );

    await command.execute(leaderboardInteraction(), keyConfig);

    expect(drawn().callerRank).toBe(2);
    expect(drawn().caller).toBeUndefined();
  });

  it("draws the caller under the table when they are further down", async () => {
    getLeaderboard.mockResolvedValue([{ rank: 1, userId: "alice", score: 12 }]);
    getRank.mockResolvedValue({ rank: 17, total: 20 });
    getScore.mockResolvedValue(3);
    resolvePlayers.mockResolvedValue(
      new Map([
        ["alice", { name: "Alice", avatar: null }],
        ["caller", { name: "Me", avatar: null }],
      ])
    );
    const interaction = leaderboardInteraction();

    await command.execute(interaction, keyConfig);

    expect(resolvePlayers.mock.calls.at(-1)![2]).toEqual(["alice", "caller"]);
    expect(drawn().caller).toEqual({
      rank: 17,
      name: "Me",
      score: 3,
      avatar: null,
    });
  });

  it("finds the caller further down the daily standings", async () => {
    getDailyStandings.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => ({
        rank: index + 1,
        userId: index === 11 ? "caller" : `player-${index + 1}`,
        score: 20 - index,
      }))
    );
    resolvePlayers.mockResolvedValue(
      new Map([
        ["player-1", { name: "One", avatar: null }],
        ["caller", { name: "Me", avatar: null }],
      ])
    );

    await command.execute(leaderboardInteraction("daily"), keyConfig);

    expect(getRank).not.toHaveBeenCalled();
    expect(drawn().caller).toEqual({
      rank: 12,
      name: "Me",
      score: 9,
      avatar: null,
    });
  });

  it("adds no row for a caller without points", async () => {
    getLeaderboard.mockResolvedValue([{ rank: 1, userId: "alice", score: 12 }]);
    resolvePlayers.mockResolvedValue(
      new Map([["alice", { name: "Alice", avatar: null }]])
    );

    await command.execute(leaderboardInteraction(), keyConfig);

    expect(resolvePlayers.mock.calls.at(-1)![2]).toEqual(["alice"]);
    expect(drawn().callerRank).toBeUndefined();
    expect(drawn().caller).toBeUndefined();
  });

  it("names players after their server nickname and drops the ones nobody can find", async () => {
    getLeaderboard.mockResolvedValue([
      { rank: 1, userId: "alice", score: 12 },
      { rank: 2, userId: "ghost", score: 8 },
      { rank: 3, userId: "bob", score: 3 },
    ]);
    resolvePlayers.mockResolvedValue(
      new Map([
        ["alice", { name: "Alice (server)", avatar: null }],
        ["bob", { name: "Bob (server)", avatar: null }],
      ])
    );
    const interaction = leaderboardInteraction();

    await command.execute(interaction, keyConfig);

    expect(resolvePlayers).toHaveBeenCalledWith(
      interaction.client,
      interaction.guildId,
      ["alice", "ghost", "bob"]
    );
    expect(renderLeaderboard.mock.calls[0]![0]).toHaveProperty("rows", [
      { rank: 1, name: "Alice (server)", score: 12, avatar: null },
      { rank: 3, name: "Bob (server)", score: 3, avatar: null },
    ]);
  });

  it.each([
    [null, "leaderboard.subtitle"],
    ["daily", "leaderboard.daily.subtitle"],
  ])("titles the %s card and shows the server icon", async (type, subtitle) => {
    const icon = { width: 128 };
    fetchImage.mockResolvedValue(icon);
    getLeaderboard.mockResolvedValue([{ rank: 1, userId: "alice", score: 12 }]);
    getDailyStandings.mockResolvedValue([
      { rank: 1, userId: "alice", score: 3 },
    ]);
    resolvePlayers.mockResolvedValue(
      new Map([["alice", { name: "Alice", avatar: null }]])
    );

    await command.execute(leaderboardInteraction(type), keyConfig);

    expect(fetchImage).toHaveBeenCalledWith("https://cdn/icon.png");
    expect(renderLeaderboard.mock.calls[0]![0]).toHaveProperty("icon", icon);
    expect(renderLeaderboard.mock.calls[0]![1]).toEqual({
      locale: "en",
      title: "leaderboard.title",
      subtitle,
      rank: "leaderboard.header.rank",
      player: "leaderboard.header.player",
      score: "leaderboard.header.score",
    });
  });

  it("answers with the empty message when no player can be found", async () => {
    getLeaderboard.mockResolvedValue([{ rank: 1, userId: "ghost", score: 5 }]);
    resolvePlayers.mockResolvedValue(new Map());
    const interaction = leaderboardInteraction();

    await command.execute(interaction, keyConfig);

    expect(renderLeaderboard).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "leaderboard.empty", files: [] })
    );
  });

  it("ranks the top ten by daily points on request", async () => {
    getDailyStandings.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => ({
        rank: index + 1,
        userId: `player-${index + 1}`,
        score: 20 - index,
      }))
    );
    resolvePlayers.mockResolvedValue(
      new Map([["player-1", { name: "One", avatar: null }]])
    );
    const interaction = leaderboardInteraction("daily");

    await command.execute(interaction, keyConfig);

    expect(resolvePlayers.mock.calls.at(-1)![2]).toHaveLength(10);
    expect(renderLeaderboard.mock.calls[0]![0]).toHaveProperty("rows", [
      { rank: 1, name: "One", score: 20, avatar: null },
    ]);
    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "leaderboard.daily.title" })
    );
  });

  it("keeps the two leaderboards apart in the cache", async () => {
    getRevision.mockReturnValue(-1);
    getLeaderboard.mockResolvedValue([{ rank: 1, userId: "alice", score: 12 }]);
    getDailyStandings.mockResolvedValue([
      { rank: 1, userId: "alice", score: 3 },
    ]);
    resolvePlayers.mockResolvedValue(
      new Map([["alice", { name: "Alice", avatar: null }]])
    );

    const hold = leaderboardInteraction();
    const daily = { ...leaderboardInteraction("daily"), guildId: hold.guildId };
    await command.execute(hold, keyConfig);
    await command.execute(daily, keyConfig);

    expect(
      renderLeaderboard.mock.calls.map(
        ([data]) => (data as { rows: unknown }).rows
      )
    ).toEqual([
      [{ rank: 1, name: "Alice", score: 12, avatar: null }],
      [{ rank: 1, name: "Alice", score: 3, avatar: null }],
    ]);
  });

  it("answers with the daily empty message when nobody won a day", async () => {
    getDailyStandings.mockResolvedValue([]);
    resolvePlayers.mockResolvedValue(new Map());
    const interaction = leaderboardInteraction("daily");

    await command.execute(interaction, keyConfig);

    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: "leaderboard.daily.empty" })
    );
  });
});

function guildMember(name: string, avatarUrl: string): GuildMember {
  const member = Object.create(GuildMember.prototype) as GuildMember;
  Object.defineProperty(member, "displayName", { value: name });
  Object.defineProperty(member, "displayAvatarURL", {
    value: () => avatarUrl,
  });
  return member;
}

function user(id: string, name: string) {
  return {
    id,
    displayName: name,
    displayAvatarURL: () => `https://cdn/users/${id}.png`,
  };
}

interface ScoreOptions {
  option?: ReturnType<typeof user> | null;
  optionMember?: unknown;
  member?: unknown;
}

function scoreInteraction({
  option = null,
  optionMember = null,
  member = null,
}: ScoreOptions) {
  const calls: string[] = [];
  return {
    calls,
    guildId: "guild",
    inGuild: () => true,
    user: user("caller", "Caller"),
    member,
    options: {
      getSubcommand: () => "score",
      getUser: () => option,
      getMember: () => optionMember,
    },
    deferReply: vi.fn(async () => {
      calls.push("deferReply");
    }),
    editReply: vi.fn(async () => {
      calls.push("editReply");
    }),
  };
}

async function runScore(options: ScoreOptions, locale = "fr") {
  const interaction = scoreInteraction(options);
  await command.execute(
    interaction as unknown as ChatInputCommandInteraction,
    makeTestConfig("four-hour-game", fourHourGameConfigSchema, {}, locale)
  );
  expect(interaction.calls).toEqual(["deferReply", "editReply"]);
  return interaction.editReply.mock.calls[0]![0] as {
    content?: string;
    files?: AttachmentBuilder[];
    allowedMentions?: unknown;
  };
}

function renderedCard(): StatCard {
  expect(renderStatCard).toHaveBeenCalledTimes(1);
  return renderStatCard.mock.calls[0]![0] as StatCard;
}

describe("/jd4h score", () => {
  it("sends the member's card as an attachment", async () => {
    getProfile.mockResolvedValue(profile);

    const reply = await runScore({
      option: user("bob", "Bob"),
      optionMember: guildMember("Bobby", "https://cdn/guilds/bob.png"),
    });

    expect(getProfile).toHaveBeenCalledWith("guild", "bob");
    expect(reply.content).toBeUndefined();
    expect(reply.files).toHaveLength(1);
    expect(reply.files![0]).toBeInstanceOf(AttachmentBuilder);
    expect(reply.files![0]!.attachment).toBe(PNG);
    expect(reply.files![0]!.name).toBe("profile.png");
  });

  it("builds the card from the profile and the server member", async () => {
    getProfile.mockResolvedValue(profile);

    await runScore({
      option: user("bob", "Bob"),
      optionMember: guildMember("Bobby", "https://cdn/guilds/bob.png"),
    });

    expect(fetchedAvatarUrl()).toBe("https://cdn/guilds/bob.png");
    const card = renderedCard();
    expect(card).toMatchObject({
      title: "Bobby",
      subtitle: "Jeu des 4h",
      rank: { position: 3, total: 17 },
    });
    expect(card.rows.flat().map((box) => [box.value, box.subtext])).toEqual([
      ["42", undefined],
      ["5", undefined],
      ["4 h 12 min", undefined],
      ["2", "record : 6"],
      ["3 oct. 2026", undefined],
      ["7", "#2 sur 9"],
    ]);
  });

  it("falls back to the Discord account when the member left the server", async () => {
    getProfile.mockResolvedValue(profile);

    await runScore({ option: user("bob", "Bob"), optionMember: null });

    expect(fetchedAvatarUrl()).toBe("https://cdn/users/bob.png");
    expect(renderedCard().title).toBe("Bob");
  });

  it("shows the caller's own card by default", async () => {
    getProfile.mockResolvedValue(profile);

    await runScore({
      member: guildMember("Captain", "https://cdn/guilds/caller.png"),
    });

    expect(getProfile).toHaveBeenCalledWith("guild", "caller");
    expect(fetchedAvatarUrl()).toBe("https://cdn/guilds/caller.png");
    expect(renderedCard().title).toBe("Captain");
  });

  it("says when the member has no score", async () => {
    getProfile.mockResolvedValue(null);

    const reply = await runScore({ option: user("bob", "Bob") }, "en");

    expect(reply).toEqual({
      content: "<@bob> has no score on this server.",
      allowedMentions: { parse: [] },
    });
    expect(renderStatCard).not.toHaveBeenCalled();
  });
});
