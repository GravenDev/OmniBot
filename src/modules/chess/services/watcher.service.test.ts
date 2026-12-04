import { DiscordAPIError, RESTJSONErrorCodes } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveGame } from "#modules/chess/live/types.js";
import type { ChessSite } from "#modules/chess/types.js";

const liveGame = vi.hoisted(() => vi.fn());
const setMoves = vi.hoisted(() => vi.fn());
const unwatch = vi.hoisted(() => vi.fn());
const getConfig = vi.hoisted(() => vi.fn());
const liveMessage = vi.hoisted(() => vi.fn());
const edit = vi.hoisted(() => vi.fn());
const streams = vi.hoisted(() => ({
  ensure: vi.fn(),
  has: vi.fn(() => false),
  close: vi.fn(),
  closeAll: vi.fn(),
}));

vi.mock("#core/config/services/config.service.js", () => ({
  default: { getConfigForModuleIn: getConfig },
}));
vi.mock("#core/guild-modules/services/module.service.js", () => ({
  default: { getActivatedGuildIds: activatedGuildIds },
}));
const active = vi.hoisted(() => vi.fn());
const activatedGuildIds = vi.hoisted(() => vi.fn(async () => ["guild"]));

vi.mock("#lib/runtime/guild-loop.js", () => ({
  presentGuilds: vi.fn((_client: unknown, ids: string[]) =>
    ids.map((id) => ({ id }))
  ),
}));
vi.mock("#lib/runtime/logger.js", () => ({
  loggerMaker: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));
vi.mock("#modules/chess/views.js", () => ({
  editable: (message: unknown) => message,
}));
vi.mock("./sites.service.js", async (importOriginal) => {
  const { default: actual } =
    await importOriginal<typeof import("./sites.service.js")>();
  return {
    default: {
      moveStreams: actual.moveStreams,
      // Each site keeps its cadence and its stream; only the feed is faked.
      siteOf: (source: ChessSite) =>
        Object.assign(Object.create(actual.siteOf(source)), { liveGame }),
    },
  };
});
vi.mock("./live-store.service.js", () => ({
  default: { setMoves, unwatch, active },
}));
vi.mock("#modules/chess/live/views.js", () => ({ liveMessage }));
vi.mock("./lichess-streams.service.js", () => ({ default: streams }));

const { default: watcher } = await import("./watcher.service.js");

const game: LiveGame = {
  id: "watch-id",
  source: "lichess",
  gameId: "I1hZ2msL",
  url: "https://lichess.org/game/I1hZ2msL",
  guildId: "guild",
  channelId: "channel",
  messageId: "message",
  ownerId: "owner",
  white: "Anonymous",
  black: "RedsTom",
  timeControl: "1800+0",
  flipped: false,
  moves: ["d2d4"],
  finished: false,
  result: "unknown",
};

function apiError(code: number): DiscordAPIError {
  return new DiscordAPIError(
    { code, message: "refused" },
    code,
    404,
    "GET",
    "/channels/channel/messages/message",
    {}
  );
}

async function poll(current: LiveGame): Promise<void> {
  // Only a watch the watcher owns is polled: track it first, as the command does.
  watcher.track(current);
  await (
    watcher as unknown as { poll: (game: LiveGame) => Promise<void> }
  ).poll(current);
}

beforeEach(() => {
  vi.clearAllMocks();
  liveGame.mockReset();
  streams.has.mockReturnValue(false);
  getConfig.mockResolvedValue({ t: (key: string) => key });
  liveMessage.mockResolvedValue({
    components: [],
    flags: 8_192,
    allowedMentions: { parse: [] },
  });
  edit.mockResolvedValue(undefined);
  setMoves.mockResolvedValue(true);
  unwatch.mockResolvedValue(undefined);
  watcher.attach(
    {
      channels: {
        fetch: vi.fn(async () => ({
          isTextBased: () => true,
          messages: { fetch: vi.fn(async () => ({ edit })) },
        })),
      },
    } as never,
    { id: "chess" } as never
  );
});

afterEach(() => {
  watcher.stopAll();
});

describe("live watcher", () => {
  it("shows the result once, then removes the finished game from the database", async () => {
    liveGame.mockResolvedValue({
      ...game,
      moves: ["d2d4", "e7e5"],
      finished: true,
      result: "white",
    });

    await poll(game);

    expect(edit).toHaveBeenCalledTimes(1);
    expect(liveMessage).toHaveBeenCalledWith(
      expect.objectContaining({ finished: true, result: "white" }),
      expect.anything(),
      2,
      false,
      false
    );
    expect(unwatch).toHaveBeenCalledWith("watch-id");
    expect(setMoves).not.toHaveBeenCalled();
  });

  it("only updates the moves while the game is in progress", async () => {
    liveGame.mockResolvedValue({
      ...game,
      moves: ["d2d4", "e7e5"],
      finished: false,
      result: "unknown",
    });

    await poll(game);

    expect(setMoves).toHaveBeenCalledWith("watch-id", ["d2d4", "e7e5"]);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(unwatch).not.toHaveBeenCalled();
  });

  it("retries a failed move edit without persisting moves it did not show", async () => {
    liveGame.mockResolvedValue({
      ...game,
      moves: ["d2d4", "e7e5"],
    });
    edit.mockRejectedValueOnce(new Error("Discord 5xx"));

    await poll(game);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(setMoves).not.toHaveBeenCalled();

    // No new move: the stored state is still the one on the public message.
    await poll(game);
    expect(edit).toHaveBeenCalledTimes(2);
    expect(setMoves).toHaveBeenCalledWith("watch-id", ["d2d4", "e7e5"]);
  });

  it("does not delete the watch when the final edit fails", async () => {
    liveGame.mockResolvedValue({
      ...game,
      moves: ["d2d4", "e7e5"],
      finished: true,
      result: "white",
    });
    edit.mockRejectedValueOnce(new Error("Discord 5xx"));

    await poll(game);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(unwatch).not.toHaveBeenCalled();

    await poll(game);
    expect(edit).toHaveBeenCalledTimes(2);
    expect(unwatch).toHaveBeenCalledWith("watch-id");
  });

  it("keeps polling after repeated feed failures", async () => {
    vi.useFakeTimers();
    try {
      liveGame.mockRejectedValue(new Error("network down"));
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(liveGame.mock.calls.length).toBeGreaterThan(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    ["message", RESTJSONErrorCodes.UnknownMessage],
    ["channel", RESTJSONErrorCodes.UnknownChannel],
    ["access", RESTJSONErrorCodes.MissingAccess],
    ["permission to attach the board", RESTJSONErrorCodes.MissingPermissions],
    ["thread, archived,", RESTJSONErrorCodes.InvalidActionOnArchivedThread],
  ])("stops the watch for good once its %s is gone", async (_what, code) => {
    vi.useFakeTimers();
    try {
      liveGame.mockResolvedValue({
        ...game,
        moves: ["d2d4", "e7e5"],
      });
      edit.mockRejectedValue(apiError(code));

      watcher.track(game);
      await vi.advanceTimersByTimeAsync(60 * 60_000);

      expect(unwatch).toHaveBeenCalledWith("watch-id");
      // Nothing left to show the game on: no further feed request.
      expect(liveGame).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops a finished game whose message was deleted", async () => {
    liveGame.mockResolvedValue({
      ...game,
      moves: ["d2d4", "e7e5"],
      finished: true,
      result: "white",
    });
    edit.mockRejectedValue(apiError(RESTJSONErrorCodes.UnknownMessage));

    await poll(game);

    expect(unwatch).toHaveBeenCalledWith("watch-id");
  });

  it("waits as long as a rate-limited site asks before polling again", async () => {
    vi.useFakeTimers();
    try {
      const { RateLimitedError } = await import("./site-requests.service.js");
      liveGame.mockRejectedValueOnce(new RateLimitedError(120_000));
      liveGame.mockResolvedValue(null);
      watcher.track(game);

      await vi.advanceTimersByTimeAsync(10_000); // first poll (30 min game)
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(100_000);
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not bring back a watch stopped while its poll was waiting on the feed", async () => {
    vi.useFakeTimers();
    try {
      let answer!: (snapshot: unknown) => void;
      liveGame.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        })
      );
      liveGame.mockResolvedValue({ ...game, moves: ["d2d4", "e7e5"] });

      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000); // the poll starts and waits
      expect(liveGame).toHaveBeenCalledTimes(1);

      watcher.forget(game.id); // Stop button, /privacy delete, uninstall…
      answer({ ...game, moves: ["d2d4", "e7e5"] });
      await vi.advanceTimersByTimeAsync(60 * 60_000);

      expect(edit).not.toHaveBeenCalled();
      expect(setMoves).not.toHaveBeenCalled();
      expect(liveGame).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["keeps failing", () => liveGame.mockRejectedValue(new Error("404"))],
    ["never shows the game", () => liveGame.mockResolvedValue(null)],
  ])(
    "gives up a watch whose feed %s, instead of polling for ever",
    async (_what, feed) => {
      vi.useFakeTimers();
      try {
        feed();
        watcher.track(game);
        await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60_000);

        expect(unwatch).toHaveBeenCalledWith("watch-id");
        const calls = liveGame.mock.calls.length;
        await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
        expect(liveGame.mock.calls.length).toBe(calls);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it("gives up a watch whose message edit keeps failing", async () => {
    vi.useFakeTimers();
    try {
      liveGame.mockResolvedValue({ ...game, moves: ["d2d4", "e7e5"] });
      edit.mockRejectedValue(new Error("Discord 5xx"));
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60_000);

      expect(unwatch).toHaveBeenCalledWith("watch-id");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not edit the message of a watch stopped while its board was drawn", async () => {
    let drawn!: (message: unknown) => void;
    liveMessage.mockReturnValueOnce(
      new Promise((resolve) => {
        drawn = resolve;
      })
    );
    liveGame.mockResolvedValue({ ...game, moves: ["d2d4", "e7e5"] });
    watcher.track(game);
    const polled = (
      watcher as unknown as { poll: (game: LiveGame) => Promise<void> }
    ).poll(game);
    await vi.waitFor(() => expect(liveMessage).toHaveBeenCalled());

    watcher.forget(game.id);
    drawn({ components: [], flags: 8_192, allowedMentions: { parse: [] } });
    await polled;

    expect(edit).not.toHaveBeenCalled();
    expect(setMoves).not.toHaveBeenCalled();
  });

  it("draws the Stop button's board only after an edit already sent", async () => {
    let sent!: () => void;
    edit.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        sent = resolve;
      })
    );
    liveGame.mockResolvedValue({ ...game, moves: ["d2d4", "e7e5"] });
    watcher.track(game);
    const polled = (
      watcher as unknown as { poll: (game: LiveGame) => Promise<void> }
    ).poll(game);
    await vi.waitFor(() => expect(edit).toHaveBeenCalled());

    // Stop clicked while the live board is on its way to Discord.
    const order: string[] = [];
    const stopped = watcher.stopShown(game, async () => {
      order.push("stopped");
    });
    await Promise.resolve();
    expect(order).toEqual([]);

    sent();
    order.push("live");
    await Promise.all([polled, stopped]);
    expect(order).toEqual(["live", "stopped"]);
  });

  it("draws Stop's board without a move whose edit failed", async () => {
    edit.mockRejectedValueOnce(new Error("Discord 500"));
    liveGame.mockResolvedValue({ ...game, moves: ["d2d4", "e7e5"] });
    watcher.track(game);
    await (
      watcher as unknown as { poll: (game: LiveGame) => Promise<void> }
    ).poll(game);

    const draw = vi.fn(async (_shown: LiveGame) => undefined);
    await watcher.stopShown(game, draw);

    expect(draw).toHaveBeenCalledWith(
      expect.objectContaining({ moves: ["d2d4"] })
    );
  });

  it("draws Stop's board from the moves the message last showed", async () => {
    let sent!: () => void;
    edit.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        sent = resolve;
      })
    );
    liveGame.mockResolvedValue({ ...game, moves: ["d2d4", "e7e5"] });
    watcher.track(game);
    const polled = (
      watcher as unknown as { poll: (game: LiveGame) => Promise<void> }
    ).poll(game);
    await vi.waitFor(() => expect(edit).toHaveBeenCalled());

    // Stop read the row before the new move was saved: one move behind.
    const draw = vi.fn(async (_shown: LiveGame) => undefined);
    const stopped = watcher.stopShown(game, draw);
    sent();
    await Promise.all([polled, stopped]);

    expect(draw).toHaveBeenCalledWith(
      expect.objectContaining({ moves: ["d2d4", "e7e5"] })
    );
  });

  it("does not resume a watch stopped while the stored watches were read", async () => {
    vi.useFakeTimers();
    try {
      let rows!: (games: LiveGame[]) => void;
      active.mockReturnValueOnce(
        new Promise((resolve) => {
          rows = resolve;
        })
      );
      liveGame.mockResolvedValue(null);
      const resumed = watcher.resume();
      await vi.advanceTimersByTimeAsync(0);

      watcher.forget(game.id); // the Stop button, during the hourly resume
      rows([game]);
      await resumed;
      await vi.advanceTimersByTimeAsync(60 * 60_000);

      expect(liveGame).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a watch through an hour of feed outage, gives it up after two", async () => {
    vi.useFakeTimers();
    try {
      liveGame.mockRejectedValue(new Error("network down"));
      watcher.track({ ...game, timeControl: "180+2" }); // blitz: 5 s base
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(unwatch).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(90 * 60_000);
      expect(unwatch).toHaveBeenCalledWith("watch-id");
    } finally {
      vi.useRealTimers();
    }
  });

  it("never gives up a watch because the bot itself is rate limited", async () => {
    vi.useFakeTimers();
    try {
      const { RateLimitedError } = await import("./site-requests.service.js");
      liveGame.mockRejectedValue(new RateLimitedError(60_000));
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);

      expect(unwatch).not.toHaveBeenCalled();
      // One attempt a minute at most: the pause the site asked for.
      expect(liveGame.mock.calls.length).toBeLessThanOrEqual(6 * 60 + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks a watch it gives up as stopped on its message", async () => {
    vi.useFakeTimers();
    try {
      liveGame.mockResolvedValue(null);
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);

      expect(unwatch).toHaveBeenCalledWith("watch-id");
      expect(liveMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: "watch-id" }),
        expect.anything(),
        expect.any(Number),
        false,
        true
      );
      expect(edit).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not redraw a board it showed when only saving the moves failed", async () => {
    vi.useFakeTimers();
    try {
      liveGame.mockResolvedValue({
        ...game,
        moves: ["d2d4", "e7e5"],
      });
      setMoves.mockRejectedValueOnce(new Error("database down"));
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(5 * 60_000);

      // Shown once: the board is up to date even though the save failed.
      expect(edit).toHaveBeenCalledTimes(1);
      expect(unwatch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops polling a watch whose row is gone when the moves are saved", async () => {
    vi.useFakeTimers();
    try {
      liveGame.mockResolvedValue({
        ...game,
        moves: ["d2d4", "e7e5"],
      });
      setMoves.mockResolvedValueOnce(false);
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(60 * 60_000);

      expect(liveGame).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not give up after two failures two hours apart", async () => {
    vi.useFakeTimers();
    try {
      const { RateLimitedError } = await import("./site-requests.service.js");
      liveGame.mockRejectedValueOnce(new Error("timeout"));
      for (let i = 0; i < 125; i++) {
        liveGame.mockRejectedValueOnce(new RateLimitedError(60_000));
      }
      liveGame.mockRejectedValueOnce(new Error("timeout"));
      liveGame.mockResolvedValue({ ...game }); // the feed is back
      watcher.track(game);

      await vi.advanceTimersByTimeAsync(3 * 60 * 60_000 + 30_000);

      // Only two real failures: a rate limit in between is not an outage.
      expect(unwatch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a Chess.com edit no sooner than its 15 s floor", async () => {
    vi.useFakeTimers();
    try {
      const chesscom = {
        ...game,
        source: "chesscom" as const,
        timeControl: "180+2",
      };
      liveGame.mockResolvedValue({
        ...chesscom,
        moves: ["d2d4", "e7e5"],
      });
      edit.mockRejectedValueOnce(new Error("Discord 5xx"));
      watcher.track(chesscom);

      await vi.advanceTimersByTimeAsync(15_000); // first poll
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(14_000);
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks a given-up watch stopped only once its row is gone", async () => {
    vi.useFakeTimers();
    try {
      liveGame.mockResolvedValue(null);
      unwatch.mockRejectedValueOnce(new Error("database down"));
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(4 * 60 * 60_000);

      expect(unwatch.mock.calls.length).toBeGreaterThanOrEqual(2);
      const stoppedDraws = liveMessage.mock.calls.filter(
        (call) => (call as unknown[])[4] === true
      );
      // Drawn as stopped after the delete that worked, not before the one
      // that failed: a retried poll could otherwise redraw it live.
      expect(stoppedDraws).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("with Lichess's game stream", () => {
    /** The doorbell the watcher gave the stream of `game`. */
    function ring(): void {
      const call = streams.ensure.mock.calls.at(-1) as unknown[] | undefined;
      (call![2] as () => void)();
    }

    beforeEach(() => {
      vi.useFakeTimers();
      liveGame.mockImplementation(async () => ({ ...game }));
    });
    afterEach(() => {
      watcher.stopAll();
      vi.useRealTimers();
    });

    it("opens the stream of a Lichess watch when it polls it", async () => {
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(streams.ensure).toHaveBeenCalledWith(
        game.id,
        game.gameId,
        expect.any(Function)
      );
    });

    it("keeps a classical or correspondence game on polling, leaving the stream slots to faster games", async () => {
      watcher.track({ ...game, id: "classical", timeControl: "5400+30" });
      watcher.track({ ...game, id: "correspondence", timeControl: "-" });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(liveGame).toHaveBeenCalledTimes(4); // every 30 s each
      expect(streams.ensure).not.toHaveBeenCalled();
    });

    it("keeps polling a Chess.com watch, with no stream", async () => {
      watcher.track({ ...game, source: "chesscom" });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(liveGame).toHaveBeenCalledTimes(4); // every 15 s
      expect(streams.ensure).not.toHaveBeenCalled();
    });

    it("reads the game as soon as the stream announces a move", async () => {
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000); // first poll (30 min game)
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5_000);

      ring();
      await vi.advanceTimersByTimeAsync(0);
      expect(liveGame).toHaveBeenCalledTimes(2);
    });

    it("reads a bullet game at most every 2 s, however fast the moves come", async () => {
      const bullet = { ...game, timeControl: "60+0" };
      watcher.track(bullet);
      await vi.advanceTimersByTimeAsync(5_000); // first poll opens the stream
      expect(liveGame).toHaveBeenCalledTimes(1);
      streams.has.mockReturnValue(true);

      ring();
      ring();
      await vi.advanceTimersByTimeAsync(1_000);
      ring();
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
    });

    describe("two streamed watches ringing together", () => {
      /** The doorbell the watcher gave the stream of the watch `id`. */
      function ringOf(id: string): void {
        const call = streams.ensure.mock.calls.findLast(
          (args: unknown[]) => args[0] === id
        ) as unknown[];
        (call[2] as () => void)();
      }

      async function trackBoth(otherChannel: string): Promise<void> {
        const bullet = { ...game, timeControl: "60+0" };
        watcher.track({ ...bullet, id: "a" });
        watcher.track({ ...bullet, id: "b", channelId: otherChannel });
        await vi.advanceTimersByTimeAsync(5_000); // first polls open the streams
        streams.has.mockReturnValue(true);
        await vi.advanceTimersByTimeAsync(10_000); // last reads 5 s ago
        expect(liveGame).toHaveBeenCalledTimes(4);
      }

      async function trackTwo(otherChannel: string): Promise<void> {
        await trackBoth(otherChannel);
        ringOf("a");
        ringOf("b");
      }

      it("gives back the turn of a watch forgotten before its read", async () => {
        await trackBoth(game.channelId);
        ringOf("a");
        watcher.forget("a");
        ringOf("b");
        await vi.advanceTimersByTimeAsync(0);
        expect(liveGame).toHaveBeenCalledTimes(5);
      });

      it("reads them 2 s apart in one channel, for Discord's edit limit there", async () => {
        await trackTwo(game.channelId);
        await vi.advanceTimersByTimeAsync(0);
        expect(liveGame).toHaveBeenCalledTimes(5);
        await vi.advanceTimersByTimeAsync(1_999);
        expect(liveGame).toHaveBeenCalledTimes(5);
        await vi.advanceTimersByTimeAsync(1);
        expect(liveGame).toHaveBeenCalledTimes(6);
      });

      it("reads them at once in two channels", async () => {
        await trackTwo("other-channel");
        await vi.advanceTimersByTimeAsync(0);
        expect(liveGame).toHaveBeenCalledTimes(6);
      });
    });

    it("reads the game again after a read during which a move came", async () => {
      let answer!: (snapshot: unknown) => void;
      liveGame.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          })
      );
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000); // the poll starts and waits
      streams.has.mockReturnValue(true);
      ring(); // a move the poll's answer may predate
      await vi.advanceTimersByTimeAsync(5_000);
      answer({ ...game });
      await vi.advanceTimersByTimeAsync(0);
      expect(liveGame).toHaveBeenCalledTimes(2);
    });

    it("polls an open stream's game only every 30 s, as a fallback", async () => {
      const bullet = { ...game, timeControl: "60+0" };
      watcher.track(bullet);
      await vi.advanceTimersByTimeAsync(5_000); // first poll, stream opening
      streams.has.mockReturnValue(true);
      await vi.advanceTimersByTimeAsync(5_000); // still 5 s: not open yet
      expect(liveGame).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(29_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(liveGame).toHaveBeenCalledTimes(3);
    });

    it("closes the stream of a watch it forgets, and ignores its late rings", async () => {
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000);
      watcher.forget(game.id);
      expect(streams.close).toHaveBeenCalledWith(game.id);

      ring();
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(liveGame).toHaveBeenCalledTimes(1);
    });

    it("closes the stream of a game that finished", async () => {
      liveGame.mockResolvedValue({
        ...game,
        moves: ["d2d4", "e7e5"],
        finished: true,
        result: "white",
      });
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(unwatch).toHaveBeenCalledWith(game.id);
      expect(streams.close).toHaveBeenCalledWith(game.id);
    });

    it("keeps the backoff of a watch whose message edit fails", async () => {
      liveGame.mockResolvedValue({ ...game, moves: ["d2d4", "e7e5"] });
      edit.mockRejectedValue(new Error("Discord 5xx"));
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000); // first poll, edit fails
      expect(liveGame).toHaveBeenCalledTimes(1);

      ring();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(liveGame).toHaveBeenCalledTimes(1);
    });

    it("retries a streamed bullet game's failed read at the bullet pace, not the 30 s fallback", async () => {
      const bullet = { ...game, timeControl: "60+0" };
      // Not yet when tracked: the stream opens at the first poll.
      streams.has.mockReturnValueOnce(false).mockReturnValue(true);
      liveGame.mockRejectedValueOnce(new Error("Lichess 5xx"));
      watcher.track(bullet);
      await vi.advanceTimersByTimeAsync(5_000); // first poll fails
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
    });

    it("retries a streamed bullet game's failed edit after 10 s, not the 30 s fallback", async () => {
      const bullet = { ...game, timeControl: "60+0" };
      // Not yet when tracked: the stream opens at the first poll.
      streams.has.mockReturnValueOnce(false).mockReturnValue(true);
      liveGame.mockResolvedValue({ ...bullet, moves: ["d2d4", "e7e5"] });
      edit.mockRejectedValueOnce(new Error("Discord 5xx"));
      watcher.track(bullet);
      await vi.advanceTimersByTimeAsync(5_000); // first poll, edit fails
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
    });

    it("does not cut short a rate limit's wait when the stream announces a move", async () => {
      const { RateLimitedError } = await import("./site-requests.service.js");
      const bullet = { ...game, timeControl: "60+0" };
      liveGame.mockRejectedValueOnce(new RateLimitedError(60_000));
      watcher.track(bullet);
      await vi.advanceTimersByTimeAsync(5_000); // first poll, rate limited
      expect(liveGame).toHaveBeenCalledTimes(1);
      streams.has.mockReturnValue(true);

      ring();
      await vi.advanceTimersByTimeAsync(59_000);
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
    });

    it("does not cut short a failed cleanup's retry when the stream announces a move", async () => {
      liveGame.mockResolvedValue({
        ...game,
        moves: ["d2d4", "e7e5"],
        finished: true,
        result: "white",
      });
      unwatch.mockRejectedValueOnce(new Error("database down"));
      watcher.track(game);
      await vi.advanceTimersByTimeAsync(10_000); // finished, cleanup fails
      expect(unwatch).toHaveBeenCalledTimes(1);
      expect(liveGame).toHaveBeenCalledTimes(1);

      ring();
      await vi.advanceTimersByTimeAsync(9_000);
      expect(liveGame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(liveGame).toHaveBeenCalledTimes(2);
    });

    it("closes every stream when it stops", () => {
      watcher.stopAll();
      expect(streams.closeAll).toHaveBeenCalled();
    });
  });
});
