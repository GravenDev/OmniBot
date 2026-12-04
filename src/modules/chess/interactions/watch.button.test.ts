import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChessSession } from "#modules/chess/types.js";

const mocks = vi.hoisted(() => ({
  ownedSession: vi.fn(),
  gameFromUrl: vi.fn(),
  watchesStart: vi.fn(),
  watchesReserve: vi.fn(),
  release: vi.fn(),
  replyEphemeral: vi.fn(),
}));

vi.mock("./common.js", () => ({
  ownedSession: mocks.ownedSession,
}));
vi.mock("#lib/runtime/logger.js", () => ({
  loggerMaker: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));
vi.mock("#modules/chess/services/sites.service.js", () => ({
  default: { gameFromUrl: mocks.gameFromUrl },
}));
vi.mock(
  "#modules/chess/services/watches.service.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("#modules/chess/services/watches.service.js")
    >()),
    default: { start: mocks.watchesStart, reserve: mocks.watchesReserve },
  })
);
vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));

import { WatchNotSavedError } from "#modules/chess/services/watches.service.js";
import watchButton from "./watch.button.js";

const t = ((key: string) => key) as never;
const config = { t } as never;
const url = "https://lichess.org/game/I1hZ2msL";

function interaction() {
  return {
    guildId: "guild",
    channelId: "channel",
    user: { id: "owner" },
    deferUpdate: vi.fn(async () => undefined),
    reply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => ({ id: "public" })),
  };
}

const session = {
  id: "session",
  ownerId: "owner",
  mode: "view",
  requestedPlayers: { lichess: "RedsTom" },
  games: [
    {
      id: "I1hZ2msL",
      source: "lichess",
      white: "Alice",
      black: "RedsTom",
      result: "unknown",
      timeControl: "1800+0",
      speed: "rapide",
      playedAt: null,
      url,
      pgn: "",
      ongoing: true,
    },
  ],
} as unknown as ChessSession;

const snapshot = {
  source: "lichess",
  gameId: "I1hZ2msL",
  url,
  white: "Alice",
  black: "RedsTom",
  timeControl: "1800+0",
  moves: ["d2d4"],
  finished: false,
  result: "unknown",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ownedSession.mockResolvedValue(session);
  mocks.gameFromUrl.mockResolvedValue(snapshot);
  mocks.watchesStart.mockResolvedValue(undefined);
  mocks.watchesReserve.mockResolvedValue({ release: mocks.release });
});

describe("list watch button", () => {
  it("frees its place without a second error when the click cannot be deferred", async () => {
    const event = interaction();
    event.deferUpdate.mockRejectedValueOnce(new Error("Unknown interaction"));

    await expect(
      watchButton.execute(event as never, ["session", "0"], config)
    ).rejects.toThrow("Unknown interaction");

    expect(mocks.replyEphemeral).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });

  it("frees its place once the watch started or failed", async () => {
    const event = interaction();
    await watchButton.execute(event as never, ["session", "0"], config);
    expect(mocks.release).toHaveBeenCalledTimes(1);

    mocks.gameFromUrl.mockRejectedValueOnce(new Error("network down"));
    await watchButton.execute(event as never, ["session", "0"], config);
    expect(mocks.release).toHaveBeenCalledTimes(2);
  });

  it("starts the same public watch as the command", async () => {
    const event = interaction();

    await watchButton.execute(event as never, ["session", "0"], config);

    expect(event.deferUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.gameFromUrl).toHaveBeenCalledWith(url);
    expect(mocks.watchesStart).toHaveBeenCalledWith(
      snapshot,
      expect.objectContaining({
        guildId: "guild",
        channelId: "channel",
        ownerId: "owner",
        requestedPlayer: "RedsTom",
        t,
      })
    );
    expect(event.followUp).not.toHaveBeenCalled();
  });

  it("answers with an ephemeral error when the game is already over", async () => {
    const event = interaction();
    mocks.gameFromUrl.mockResolvedValue(null);

    await watchButton.execute(event as never, ["session", "0"], config);

    expect(mocks.watchesStart).not.toHaveBeenCalled();
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(event, "live.noGame");
    expect(event.followUp).not.toHaveBeenCalled();
  });

  it("recognises button interactions", () => {
    expect(watchButton.check({ isButton: () => true } as never)).toBe(true);
    expect(watchButton.check({ isButton: () => false } as never)).toBe(false);
  });

  it("refuses a watch started from an analysis list", async () => {
    const event = interaction();
    mocks.ownedSession.mockResolvedValue({ ...session, mode: "analyse" });

    await watchButton.execute(event as never, ["session", "0"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(event, "error.invalid");
    expect(event.reply).not.toHaveBeenCalled();
    expect(event.deferUpdate).not.toHaveBeenCalled();
  });

  it("says the watch did not start when it cannot be saved", async () => {
    const event = interaction();
    mocks.watchesStart.mockRejectedValueOnce(
      new WatchNotSavedError(new Error("database down"))
    );

    await watchButton.execute(event as never, ["session", "0"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(event, "live.notSaved");
  });

  it("answers with an ephemeral error when the feed throws", async () => {
    const event = interaction();
    mocks.gameFromUrl.mockRejectedValueOnce(new Error("network down"));

    await watchButton.execute(event as never, ["session", "0"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(event, "error.url");
    expect(event.followUp).not.toHaveBeenCalled();
  });

  it("refuses before publishing where the watcher could not edit the board", async () => {
    const event = interaction();
    mocks.watchesReserve.mockResolvedValue({
      refusal: "live.missingPermissions",
    });

    await watchButton.execute(event as never, ["session", "0"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      event,
      "live.missingPermissions"
    );
    expect(event.deferUpdate).not.toHaveBeenCalled();
    expect(mocks.watchesStart).not.toHaveBeenCalled();
  });
});
