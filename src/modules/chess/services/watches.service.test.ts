import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TFunction } from "#lib/i18n.js";
import type { LiveSnapshot } from "#modules/chess/live/types.js";
import { PUBLIC_FLAGS } from "#modules/chess/views.js";
import {
  reserveWatch,
  startWatchFlow,
  WatchNotSavedError,
} from "./watches.service.js";

const watch = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());
const liveMessage = vi.hoisted(() => vi.fn());
const missingNames = vi.hoisted(() => vi.fn());

vi.mock("#lib/permissions.js", () => ({
  missingBotPermissionNames: missingNames,
}));

const countActive = vi.hoisted(() => vi.fn());
// The real bookkeeping of watches being started, without the database.
const starting = vi.hoisted(() => {
  const entries: { guildId: string; ownerId: string }[] = [];
  return {
    reserve(guildId: string, ownerId: string) {
      const entry = { guildId, ownerId };
      entries.push(entry);
      return () => {
        entries.splice(entries.indexOf(entry), 1);
      };
    },
    startingCount(where: { guildId: string; ownerId?: string }) {
      return entries.filter(
        (entry) =>
          entry.guildId === where.guildId &&
          (!where.ownerId || entry.ownerId === where.ownerId)
      ).length;
    },
  };
});

vi.mock("./live-store.service.js", () => ({
  default: { watch, countActive, ...starting },
}));
vi.mock("./watcher.service.js", () => ({
  default: { track },
}));
vi.mock("#modules/chess/live/views.js", () => ({ liveMessage }));

const t = ((key: string) => key) as TFunction;

const snapshot: LiveSnapshot = {
  source: "lichess",
  gameId: "I1hZ2msL",
  url: "https://lichess.org/I1hZ2msL",
  white: "Alice",
  black: "RedsTom",
  timeControl: "1800+0",
  moves: ["d2d4"],
  finished: false,
  result: "unknown",
};

function context(
  send = vi.fn(async () => ({ id: "public-message", edit: vi.fn() }))
) {
  return {
    guildId: "guild",
    channelId: "channel",
    ownerId: "owner",
    t,
    send,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  watch.mockImplementation(async (game) => ({ ...game }));
  countActive.mockResolvedValue(0);
  liveMessage.mockResolvedValue({
    components: [],
    flags: PUBLIC_FLAGS,
    allowedMentions: { parse: [] },
  });
});

describe("shared watch flow", () => {
  it("publishes the board and remembers the message for an ongoing game", async () => {
    const send = vi.fn(async () => ({ id: "public-message" }));

    await startWatchFlow(snapshot, context(send));

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ flags: PUBLIC_FLAGS })
    );
    expect(watch).toHaveBeenCalledWith(
      expect.objectContaining({
        messageId: "public-message",
        flipped: false,
        result: "unknown",
      })
    );
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("carries a custom starting position into the stored watch", async () => {
    const fen = "4k3/8/8/8/8/4P3/8/4K3 w - - 0 1";
    await startWatchFlow(
      { ...snapshot, startFen: fen, moves: ["e3e4"] },
      context()
    );

    expect(watch).toHaveBeenCalledWith(
      expect.objectContaining({ startFen: fen, moves: ["e3e4"] })
    );
  });

  it("keeps the requested player at the bottom and leaves finished games out of the DB", async () => {
    await startWatchFlow(
      { ...snapshot, finished: true, result: "black" },
      { ...context(), requestedPlayer: "RedsTom" }
    );

    expect(watch).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();

    await startWatchFlow(snapshot, {
      ...context(),
      requestedPlayer: "RedsTom",
    });
    expect(watch).toHaveBeenCalledWith(
      expect.objectContaining({ flipped: true })
    );
  });

  it("marks the board stopped when the watch cannot be saved", async () => {
    const edit = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ id: "public-message", edit }));
    watch.mockRejectedValueOnce(new Error("database down"));

    await expect(
      startWatchFlow(snapshot, context(send))
    ).rejects.toBeInstanceOf(WatchNotSavedError);

    // Its buttons would act on a watch that does not exist: no live board left.
    expect(liveMessage).toHaveBeenLastCalledWith(
      expect.anything(),
      t,
      1,
      false,
      true
    );
    expect(edit).toHaveBeenCalledWith(
      expect.objectContaining({ flags: PUBLIC_FLAGS })
    );
    expect(track).not.toHaveBeenCalled();
  });
});

async function refusalOf(
  ...args: Parameters<typeof reserveWatch>
): Promise<string | null> {
  const start = await reserveWatch(...args);
  if ("refusal" in start) return start.refusal;
  start.release();
  return null;
}

describe("reserveWatch", () => {
  const channel = { isDMBased: () => false };
  const guild = { id: "guild" };

  it("lets a watch start where the bot can read and edit its message", async () => {
    missingNames.mockResolvedValue(null);
    expect(
      await refusalOf(
        { guild, channel, guildId: "guild", user: { id: "owner" } } as never,
        t
      )
    ).toBeNull();
    expect(missingNames).toHaveBeenCalledWith(
      guild,
      channel,
      ["ViewChannel", "ReadMessageHistory", "AttachFiles"],
      t
    );
  });

  it("names the permissions the watcher would lack to edit the board", async () => {
    missingNames.mockResolvedValue("permission.ReadMessageHistory");
    expect(
      await refusalOf(
        { guild, channel, guildId: "guild", user: { id: "owner" } } as never,
        t
      )
    ).toBe("live.missingPermissions");
  });

  it("refuses outside a guild channel", async () => {
    expect(await refusalOf({ guild: null, channel } as never, t)).toBe(
      "error.invalid"
    );
  });

  const asked = {
    guild,
    channel,
    guildId: "guild",
    user: { id: "owner" },
  } as never;

  it("refuses a fourth watch of the same member", async () => {
    missingNames.mockResolvedValue(null);
    countActive.mockImplementation(async (where: { ownerId?: string }) =>
      where.ownerId ? 3 : 3
    );
    expect(await refusalOf(asked, t)).toBe("live.limitMember");
    expect(countActive).toHaveBeenCalledWith({
      guildId: "guild",
      ownerId: "owner",
    });
  });

  it("counts the watches still starting, so quick clicks cannot pass the limit", async () => {
    missingNames.mockResolvedValue(null);
    countActive.mockImplementation(async (where: { ownerId?: string }) =>
      where.ownerId ? 2 : 2
    );
    const [first, second] = await Promise.all([
      reserveWatch(asked, t),
      reserveWatch(asked, t),
    ]);

    // Two quick clicks of one member: only one place was left.
    expect("release" in first).toBe(true);
    expect(second).toEqual({ refusal: "live.limitMember" });
    if ("release" in first) first.release();
    expect(await refusalOf(asked, t)).toBeNull();
  });

  it("still counts a watch that wrote its row while the counts were read", async () => {
    missingNames.mockResolvedValue(null);
    const queries: ((value: number) => void)[] = [];
    countActive.mockImplementation(
      () => new Promise<number>((resolve) => queries.push(resolve))
    );
    const other = starting.reserve("guild", "owner");
    const pending = reserveWatch(asked, t);
    await vi.waitFor(() => expect(queries).toHaveLength(2));
    // That start wrote its row after these queries began, then freed its place.
    other();
    for (const resolve of queries) resolve(2);

    expect(await pending).toEqual({ refusal: "live.limitMember" });
  });

  it("refuses an eleventh watch on the same server", async () => {
    missingNames.mockResolvedValue(null);
    countActive.mockImplementation(async (where: { ownerId?: string }) =>
      where.ownerId ? 0 : 10
    );
    expect(await refusalOf(asked, t)).toBe("live.limitGuild");
  });
});
