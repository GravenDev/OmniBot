import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deferReply = vi.hoisted(() => vi.fn());
const editReply = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());
const watch = vi.hoisted(() => vi.fn());
const currentGame = vi.hoisted(() => vi.fn());
const listGames = vi.hoisted(() => vi.fn());
const liveMessage = vi.hoisted(() => vi.fn());

const replyEphemeral = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn());
const createSession = vi.hoisted(() => vi.fn());
const missingNames = vi.hoisted(() => vi.fn());

vi.mock("#lib/reply.js", () => ({ replyEphemeral }));
vi.mock("#lib/permissions.js", () => ({
  missingBotPermissionNames: missingNames,
}));
vi.mock("#modules/chess/services/sites.service.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#modules/chess/services/sites.service.js")
  >()),
  fetchGameFromUrl: vi.fn(),
  gameFromUrl: vi.fn(),
  siteOf: () => ({ currentGame, listGames }),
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

function interaction() {
  return {
    options: {
      getSubcommandGroup: () => "watch",
      getSubcommand: () => "lichess",
      getString: (name: string) =>
        name === "username" ? "RedsTom" : undefined,
    },
    guildId: "guild",
    channelId: "channel",
    guild: { id: "guild" },
    channel: { isDMBased: () => false },
    user: { id: "owner" },
    deferReply,
    editReply,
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
    // Its place in the limits is the stored row from now on.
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

describe("/chess view of an account", () => {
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
    const command = interaction();
    command.options.getSubcommandGroup = () => "view";

    await chessCommand.execute(command as never, config as never);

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
});
