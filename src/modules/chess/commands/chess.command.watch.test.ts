import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";

silenceLogs();

const deferReply = vi.hoisted(() => vi.fn());
const editReply = vi.hoisted(() => vi.fn());
const deleteReply = vi.hoisted(() => vi.fn());
const followUp = vi.hoisted(() => vi.fn());
const reply = vi.hoisted(() => vi.fn());
const showModal = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());
const watch = vi.hoisted(() => vi.fn());
const currentGame = vi.hoisted(() => vi.fn());
const listGames = vi.hoisted(() => vi.fn());
const fetchGameFromUrl = vi.hoisted(() => vi.fn());
const gameFromUrl = vi.hoisted(() => vi.fn());
const liveMessage = vi.hoisted(() => vi.fn());
const getForUser = vi.hoisted(() => vi.fn(async () => ({})));

const replyEphemeral = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn());
const createSession = vi.hoisted(() => vi.fn());
const missingNames = vi.hoisted(() => vi.fn());

vi.mock("#lib/discord/reply.js", () => ({ replyEphemeral }));
vi.mock("#lib/discord/permissions.js", () => ({
  missingBotPermissionNames: missingNames,
}));
vi.mock("#modules/chess/services/sites.service.js", () => ({
  default: {
    siteOf: () => ({ listGames, currentGame }),
    fetchGameFromUrl,
    gameFromUrl,
  },
}));
vi.mock("#modules/chess/services/live-store.service.js", () => ({
  default: {
    watch,
    get: vi.fn(),
    active: vi.fn(),
    setMoves: vi.fn(),
    countActive: vi.fn(async () => 0),
    startingCount: vi.fn(() => 0),
    reserve: vi.fn(() => release),
  },
}));
vi.mock("#modules/chess/services/account.service.js", () => ({
  default: { getForUser },
}));
vi.mock("#modules/chess/live/views.js", () => ({
  liveMessage,
  liveNavId: vi.fn(),
}));
vi.mock("#modules/chess/services/watcher.service.js", () => ({
  default: { track, attach: vi.fn(), resume: vi.fn() },
}));
vi.mock("#modules/chess/services/session.service.js", () => ({
  default: { create: createSession },
}));

const { default: chessCommand } = await import("./chess.command.js");

const snapshot = {
  source: "lichess",
  gameId: "I1hZ2msL",
  url: "https://lichess.org/game/I1hZ2msL",
  white: "Anonymous",
  black: "RedsTom",
  timeControl: "1800+0",
  moves: ["d2d4"],
  finished: false,
  result: "unknown",
};

function interaction(
  subcommand = "watch",
  strings: Record<string, string | null> = {
    platform: "lichess",
    username: "RedsTom",
  }
) {
  return {
    options: {
      getSubcommand: () => subcommand,
      getString: (name: string) => strings[name] ?? null,
      getUser: () => null,
    },
    guildId: "guild",
    channelId: "channel",
    guild: { id: "guild" },
    channel: { isDMBased: () => false },
    user: { id: "owner" },
    deferReply,
    editReply,
    deleteReply,
    followUp,
    reply,
    showModal,
  };
}

const config = { t: (key: string) => key, locale: "fr" };

beforeEach(() => {
  vi.clearAllMocks();
  deferReply.mockResolvedValue(undefined);
  missingNames.mockResolvedValue(null);
  editReply.mockResolvedValue({ id: "public-message", edit: vi.fn() });
  currentGame.mockResolvedValue(snapshot);
  liveMessage.mockResolvedValue({
    components: [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  });
  watch.mockImplementation(async (game) => ({ ...game, finished: false }));
  getForUser.mockResolvedValue({});
});

describe("/chess watch response", () => {
  it("posts the board as the command's public reply", async () => {
    await chessCommand.execute(interaction() as never, config as never);

    expect(deferReply).toHaveBeenCalledTimes(1);
    expect(deferReply).toHaveBeenCalledWith();

    expect(editReply).toHaveBeenCalledTimes(1);
    const posted = editReply.mock.calls[0]?.[0] as {
      content?: string;
      flags: number;
    };
    expect(posted).not.toHaveProperty("content");
    expect(posted.flags).toBe(MessageFlags.IsComponentsV2);
    expect(posted.flags & MessageFlags.Ephemeral).toBeFalsy();

    expect(watch).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: "public-message" })
    );
    expect(track).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("refuses, privately, a channel where the board could not be updated", async () => {
    missingNames.mockResolvedValue("permission.ReadMessageHistory");
    const event = interaction();

    await chessCommand.execute(event as never, config as never);

    expect(replyEphemeral).toHaveBeenCalledWith(
      event,
      "live.missingPermissions"
    );
    expect(deferReply).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("tells the member the site is busy rather than blaming the player", async () => {
    const { RateLimitedError } =
      await import("#modules/chess/services/site-requests.service.js");
    currentGame.mockRejectedValueOnce(new RateLimitedError(30_000));

    await chessCommand.execute(interaction() as never, config as never);

    expect(JSON.stringify(editReply.mock.calls.at(-1))).toContain(
      "error.rateLimited"
    );
  });

  it("frees its place without a second error when the reply cannot be deferred", async () => {
    deferReply.mockRejectedValueOnce(new Error("Unknown interaction"));

    await expect(
      chessCommand.execute(interaction() as never, config as never)
    ).rejects.toThrow("Unknown interaction");

    expect(editReply).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("says the watch did not start when it cannot be saved", async () => {
    watch.mockRejectedValueOnce(new Error("database down"));

    await chessCommand.execute(interaction() as never, config as never);

    expect(JSON.stringify(editReply.mock.calls.at(-1))).toContain(
      "live.notSaved"
    );
    expect(track).not.toHaveBeenCalled();
  });
});

describe("/chess games", () => {
  it("lists the player's games in the deferred answer", async () => {
    const game = {
      id: "g1",
      source: "lichess",
      white: "RedsTom",
      black: "Anonymous",
      result: "white",
      timeControl: "180+2",
      speed: "blitz",
      playedAt: null,
      url: null,
      pgn: "1. e4 *",
    };
    listGames.mockResolvedValue([game as never]);
    createSession.mockImplementation((ownerId, mode, side, games) => ({
      id: "list-id",
      ownerId,
      mode,
      view: "board",
      side,
      games,
      page: 1,
      ply: 0,
      flipped: false,
      expiresAt: Date.now() + 60_000,
    }));

    await chessCommand.execute(
      interaction("games", {
        platform: "lichess",
        username: "RedsTom",
      }) as never,
      config as never
    );

    expect(createSession).toHaveBeenCalledWith(
      "owner",
      "view",
      "white",
      [game],
      {
        requestedPlayer: "RedsTom",
      }
    );
    expect(deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const listed = JSON.stringify(editReply.mock.calls[0]?.[0]);
    expect(listed).toContain("list.title");
    expect(listed).toContain("chess-pick:list-id:0");
  });

  it("uses the member's linked account when no username is passed", async () => {
    getForUser.mockResolvedValueOnce({ lichess: "LinkedHero" });
    listGames.mockResolvedValue([]);

    await chessCommand.execute(
      interaction("games", {}) as never,
      config as never
    );

    expect(listGames).toHaveBeenCalledWith("LinkedHero");
  });

  it("names the site that failed when the other one has no game", async () => {
    getForUser.mockResolvedValueOnce({ lichess: "Hero", chesscom: "Hero" });
    listGames
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("chess.com down"));

    await chessCommand.execute(
      interaction("games", {}) as never,
      config as never
    );

    const answer = JSON.stringify(editReply.mock.calls[0]?.[0]);
    expect(answer).toContain("error.noGames");
    expect(answer).toContain("list.unavailable");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("names the site that failed when the other one still lists games", async () => {
    getForUser.mockResolvedValueOnce({ lichess: "Hero", chesscom: "Hero" });
    listGames
      .mockResolvedValueOnce([{ id: "g1", source: "lichess" } as never])
      .mockRejectedValueOnce(new Error("chess.com down"));
    createSession.mockReturnValue({
      id: "list-id",
      ownerId: "owner",
      mode: "view",
      view: "board",
      side: "white",
      games: [],
      page: 1,
      ply: 0,
      flipped: false,
      expiresAt: Date.now() + 60_000,
    });

    await chessCommand.execute(
      interaction("games", {}) as never,
      config as never
    );

    expect(createSession).toHaveBeenCalledWith(
      "owner",
      "view",
      "white",
      [{ id: "g1", source: "lichess" }],
      {
        requestedPlayer: undefined,
        requestedPlayers: { lichess: "Hero", chesscom: "Hero" },
        unavailableSources: ["chesscom"],
      }
    );
  });
});

describe("/chess game & /chess account", () => {
  it("opens the PGN modal when /chess game has no URL", async () => {
    await chessCommand.execute(
      interaction("game", {}) as never,
      config as never
    );
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it("replies with the ephemeral account panel on /chess account", async () => {
    await chessCommand.execute(
      interaction("account", {}) as never,
      config as never
    );
    expect(reply).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(reply.mock.calls[0]?.[0])).toContain("account.title");
  });

  it("opens a game from URL and handles bad PGN or fetch errors", async () => {
    fetchGameFromUrl.mockResolvedValueOnce({
      id: "g1",
      source: "url",
      white: "A",
      black: "B",
      result: "white",
      timeControl: "180+0",
      speed: "blitz",
      playedAt: null,
      url: "https://lichess.org/abcdefgh",
      pgn: "1. e4 e5 *",
    });
    createSession.mockReturnValueOnce({
      id: "b1",
      ownerId: "owner",
      mode: "view",
      view: "board",
      side: "white",
      games: [],
      page: 1,
      ply: 0,
      flipped: false,
      expiresAt: Date.now() + 60_000,
    });
    await chessCommand.execute(
      interaction("game", { url: "https://lichess.org/abcdefgh" }) as never,
      config as never
    );
    expect(deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });

    fetchGameFromUrl.mockResolvedValueOnce({ pgn: "" });
    await chessCommand.execute(
      interaction("game", { url: "https://lichess.org/badpgn00" }) as never,
      config as never
    );
    expect(JSON.stringify(editReply.mock.calls.at(-1))).toContain("error.pgn");

    fetchGameFromUrl.mockRejectedValueOnce(new Error("404"));
    await chessCommand.execute(
      interaction("game", { url: "https://lichess.org/missing0" }) as never,
      config as never
    );
    expect(JSON.stringify(editReply.mock.calls.at(-1))).toContain("error.url");
  });

  it("validates platform/username/linked-account errors on /chess games and watch", async () => {
    const noPlat = interaction("games", { username: "Magnus" });
    await chessCommand.execute(noPlat as never, config as never);
    expect(replyEphemeral).toHaveBeenCalledWith(
      noPlat,
      "error.platformRequired",
      expect.anything()
    );

    const noLinked = interaction("games", {});
    await chessCommand.execute(noLinked as never, config as never);
    expect(replyEphemeral).toHaveBeenCalledWith(
      noLinked,
      "error.noLinkedAccount",
      expect.anything()
    );

    const otherMember = {
      ...interaction("games", { platform: "lichess" }),
      options: {
        getSubcommand: () => "games",
        getString: (name: string) => (name === "platform" ? "lichess" : null),
        getUser: () => ({ id: "other-user" }),
      },
    };
    await chessCommand.execute(otherMember as never, config as never);
    expect(replyEphemeral).toHaveBeenCalledWith(
      otherMember,
      "error.memberNoLinkedAccount",
      expect.anything()
    );

    gameFromUrl.mockResolvedValueOnce(null);
    await chessCommand.execute(
      interaction("watch", { url: "https://lichess.org/abcdefgh" }) as never,
      config as never
    );
    expect(JSON.stringify(editReply.mock.calls.at(-1))).toContain(
      "live.noGame"
    );
  });
});
