import { setTimeout as sleep } from "node:timers/promises";
import type { Guild, TextBasedChannel } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Module } from "#lib/module/module.js";
import type { FourHourGameConfigSchema } from "#modules/four-hour-game/four-hour-game.config.js";
import type { HistoryReader } from "#modules/four-hour-game/types.js";
import type { ScoredPoint } from "./four-hour-game.service.js";

interface LastMessageRow {
  guildId: string;
  channelId: string;
  messageId: string;
  authorId: string;
  sentAt: Date;
  scoringFrom?: Date;
}

interface PointRow {
  id: number;
  guildId: string;
  userId: string;
  heldSeconds: number;
  awardedAt: Date;
}

interface DailyBestRow {
  guildId: string;
  day: string;
  userId: string;
  heldSeconds: number;
}

const lastMessages = new Map<string, LastMessageRow>();
const scores = new Map<string, number>();
const points: PointRow[] = [];
const dailyBests = new Map<string, DailyBestRow>();
const closedDays = new Map<string, string>();
const key = (guildId: string, userId: string) => `${guildId}:${userId}`;

// Whether an interactive transaction is running, to tell writes made in it.
const transaction = vi.hoisted(() => ({ open: false }));

vi.mock("#lib/runtime/database.js", () => ({
  default: {
    fourHourGameLastMessage: {
      async findUnique({ where }: { where: { guildId: string } }) {
        const row = lastMessages.get(where.guildId) ?? null;
        await sleep(5);
        return row;
      },
      // Like Prisma: `update` applies to a row already there.
      async upsert({
        create,
        update,
      }: {
        create: LastMessageRow;
        update: Partial<LastMessageRow>;
      }) {
        const existing = lastMessages.get(create.guildId);
        const row = existing ? { ...existing, ...update } : create;
        lastMessages.set(create.guildId, row);
        return row;
      },
      async deleteMany({
        where,
      }: {
        where: { guildId: string; authorId?: string };
      }) {
        const row = lastMessages.get(where.guildId);
        if (!row || (where.authorId && row.authorId !== where.authorId)) {
          return { count: 0 };
        }
        lastMessages.delete(where.guildId);
        return { count: 1 };
      },
    },
    fourHourGameScore: {
      async findUnique({
        where,
      }: {
        where: { guildId_userId: { guildId: string; userId: string } };
      }) {
        const { guildId, userId } = where.guildId_userId;
        const score = scores.get(key(guildId, userId));
        return score === undefined ? null : { guildId, userId, score };
      },
      async deleteMany({
        where,
      }: {
        where: { guildId: string; userId: string };
      }) {
        const count = scores.delete(key(where.guildId, where.userId)) ? 1 : 0;
        return { count };
      },
      async count({
        where,
      }: {
        where: {
          guildId: string;
          score?: { gt: number };
          OR?: (
            | { score: { gt: number } }
            | { score: number; userId: { lt: string } }
          )[];
        };
      }) {
        return [...scores].filter(([k, score]) => {
          const [guildId, userId] = k.split(":") as [string, string];
          if (guildId !== where.guildId) return false;
          if (where.score && !(score > where.score.gt)) return false;
          if (where.OR) {
            return where.OR.some((clause) =>
              typeof clause.score === "number"
                ? score === clause.score &&
                  userId < (clause as { userId: { lt: string } }).userId.lt
                : score > clause.score.gt
            );
          }
          return true;
        }).length;
      },
      async findMany({
        where,
        skip = 0,
        take,
      }: {
        where: { guildId: string; score?: { gt: number } };
        skip?: number;
        take: number;
      }) {
        return [...scores]
          .map(([k, score]) => {
            const [guildId, userId] = k.split(":") as [string, string];
            return { guildId, userId, score };
          })
          .filter(
            (row) =>
              row.guildId === where.guildId &&
              (where.score === undefined || row.score > where.score.gt)
          )
          .sort((a, b) => b.score - a.score || a.userId.localeCompare(b.userId))
          .slice(skip, skip + take);
      },
      async upsert({
        create,
        update,
      }: {
        create: { guildId: string; userId: string; score: number };
        update: { score: number | { increment: number } };
      }) {
        const k = key(create.guildId, create.userId);
        const current = scores.get(k);
        const score =
          current === undefined
            ? create.score
            : typeof update.score === "number"
              ? update.score
              : current + update.score.increment;
        scores.set(k, score);
        return { ...create, score };
      },
    },
    fourHourGamePoint: {
      async create({ data }: { data: Omit<PointRow, "id"> }) {
        const row = { id: points.length + 1, ...data };
        points.push(row);
        return row;
      },
      async deleteMany({
        where,
      }: {
        where: { guildId: string; userId: string };
      }) {
        const kept = points.filter(
          (row) => row.guildId !== where.guildId || row.userId !== where.userId
        );
        const count = points.length - kept.length;
        points.splice(0, points.length, ...kept);
        return { count };
      },
      async findMany({
        where,
        orderBy,
      }: {
        where: { guildId: string };
        orderBy?: unknown;
      }) {
        const chronological =
          JSON.stringify(orderBy) ===
          JSON.stringify([{ awardedAt: "asc" }, { id: "asc" }]);
        return points
          .filter((row) => row.guildId === where.guildId)
          .sort((a, b) =>
            chronological
              ? a.awardedAt.getTime() - b.awardedAt.getTime() || a.id - b.id
              : 0
          )
          .map(({ userId, heldSeconds, awardedAt }) => ({
            userId,
            heldSeconds,
            awardedAt,
          }));
      },
    },
    fourHourGameDailyBest: {
      async findUnique({
        where,
      }: {
        where: { guildId_day: { guildId: string; day: string } };
      }) {
        const { guildId, day } = where.guildId_day;
        return dailyBests.get(key(guildId, day)) ?? null;
      },
      async upsert({
        create,
        update,
      }: {
        create: DailyBestRow;
        update: Pick<DailyBestRow, "userId" | "heldSeconds">;
      }) {
        const k = key(create.guildId, create.day);
        const current = dailyBests.get(k);
        const row = current ? { ...current, ...update } : create;
        dailyBests.set(k, row);
        return row;
      },
      async findMany({
        where,
      }: {
        where: {
          guildId: string;
          day: { gt: string; lte: string } | { in: string[] };
        };
      }) {
        const { day } = where;
        return [...dailyBests.values()]
          .filter(
            (row) =>
              row.guildId === where.guildId &&
              ("in" in day
                ? day.in.includes(row.day)
                : row.day > day.gt && row.day <= day.lte)
          )
          .sort((a, b) => a.day.localeCompare(b.day))
          .map(({ day, userId, heldSeconds }) => ({
            day,
            userId,
            heldSeconds,
          }));
      },
      async groupBy({
        where,
      }: {
        where: { guildId: string; day: { lte: string } };
      }) {
        const counts = new Map<string, number>();
        for (const row of dailyBests.values()) {
          if (row.guildId === where.guildId && row.day <= where.day.lte) {
            counts.set(row.userId, (counts.get(row.userId) ?? 0) + 1);
          }
        }
        return [...counts].map(([userId, count]) => ({
          userId,
          _count: { _all: count },
        }));
      },
      async deleteMany({
        where,
      }: {
        where: {
          guildId: string;
          userId?: string;
          day?: { gt?: string; lte?: string };
        };
      }) {
        let count = 0;
        for (const [k, row] of dailyBests) {
          if (
            row.guildId === where.guildId &&
            (where.userId === undefined || row.userId === where.userId) &&
            (where.day?.gt === undefined || row.day > where.day.gt) &&
            (where.day?.lte === undefined || row.day <= where.day.lte)
          ) {
            dailyBests.delete(k);
            count++;
          }
        }
        return { count };
      },
    },
    fourHourGameDailyState: {
      async findUnique({ where }: { where: { guildId: string } }) {
        const closedDay = closedDays.get(where.guildId);
        return closedDay ? { guildId: where.guildId, closedDay } : null;
      },
      async create({ data }: { data: { guildId: string; closedDay: string } }) {
        closedDays.set(data.guildId, data.closedDay);
        return data;
      },
      async update({
        where,
        data,
      }: {
        where: { guildId: string };
        data: { closedDay: string };
      }) {
        closedDays.set(where.guildId, data.closedDay);
        return { guildId: where.guildId, ...data };
      },
      async updateMany({
        where,
        data,
      }: {
        where: { guildId: string; closedDay: string };
        data: { closedDay: string };
      }) {
        if (closedDays.get(where.guildId) !== where.closedDay) {
          return { count: 0 };
        }
        closedDays.set(where.guildId, data.closedDay);
        return { count: 1 };
      },
      async deleteMany({ where }: { where: { guildId: string } }) {
        return { count: closedDays.delete(where.guildId) ? 1 : 0 };
      },
    },
    async $transaction(
      this: unknown,
      operations: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)
    ) {
      if (typeof operations !== "function") {
        return Promise.all(operations);
      }
      transaction.open = true;
      try {
        return await operations(this);
      } finally {
        transaction.open = false;
      }
    },
  },
}));

// For a guild that comes back, which goes through round-sync and the daily
// close.
const getConfigForModuleIn = vi.hoisted(() => vi.fn());
vi.mock("#core/config/services/config.service.js", () => ({
  default: { getConfigForModuleIn },
}));
const getModuleStateFromGuildIdIn = vi.hoisted(() => vi.fn());
vi.mock("#core/guild-modules/services/module.service.js", () => ({
  default: { getModuleStateFromGuildIdIn },
}));
const announcePoint = vi.hoisted(() => vi.fn());
vi.mock("./point-announcement.service.js", () => ({
  default: { announcePoint },
}));

const { default: prisma } = await import("#lib/runtime/database.js");
const { default: service } = await import("./four-hour-game.service.js");
const { default: channelHistoryService } =
  await import("./channel-history.service.js");
const { default: guildReturnListeners } =
  await import("#modules/four-hour-game/listeners/guild-return.listener.js");

const DELAY = 4 * 60 * 60;

// The startup replay, as round-sync runs it: within the guild's queue, the
// points caught up handed to `announce`.
async function resync(
  guildId: string,
  channelId: string,
  history: HistoryReader,
  delaySeconds: number,
  now?: Date
): Promise<ScoredPoint[]> {
  let caughtUp: ScoredPoint[] = [];
  await service.syncRound(
    guildId,
    async () => ({
      channelId,
      history,
      delaySeconds,
      announce: async (points) => {
        caughtUp = points;
      },
    }),
    now
  );
  return caughtUp;
}
const start = new Date("2026-10-02T10:00:00Z");
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
const point = (score: number) => ({
  kind: "point",
  winnerId: "alice",
  score,
  heldSeconds: DELAY,
  heldSince: start,
  countedFrom: start,
});

function message(
  authorId: string,
  sentAt: Date,
  { guildId = "guild", channelId = "game" } = {}
) {
  return {
    guildId,
    channelId,
    messageId: `${authorId}-${sentAt.getTime()}`,
    authorId,
    sentAt,
  };
}

beforeEach(() => {
  lastMessages.clear();
  scores.clear();
  points.length = 0;
  dailyBests.clear();
  closedDays.clear();
});

describe("FourHourGameService.handleMessage", () => {
  it("waits for the startup replay before scoring a live message", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    let finishReplay = () => {};
    service.waitForStartup(
      new Promise<void>((resolve) => {
        finishReplay = resolve;
      })
    );

    const live = service.handleMessage(message("bob", at(DELAY)), DELAY);
    await sleep(10);
    expect(lastMessages.get("guild")?.authorId).toBe("alice");

    finishReplay();
    expect(await live).toEqual(point(1));
    service.waitForStartup(Promise.resolve());
  });

  it("queues a live message behind the replay that took its guild first", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    let loadRound = () => {};
    const loaded = new Promise<void>((resolve) => {
      loadRound = resolve;
    });
    const replay = service.syncRound("guild", async () => {
      await loaded;
      // bob replied while the bot was down: the replay scores alice's point.
      return {
        channelId: "game",
        history: {
          latest: async () => [],
          since: async () => [
            {
              messageId: `alice-${start.getTime()}`,
              authorId: "alice",
              sentAt: start,
            },
            { messageId: "bob", authorId: "bob", sentAt: at(DELAY) },
          ],
        },
        delaySeconds: DELAY,
        announce: async () => undefined,
      };
    });

    // carol posts live before the replay could even read its configuration.
    const live = service.handleMessage(message("carol", at(DELAY + 60)), DELAY);
    loadRound();
    await replay;

    expect(scores.get(key("guild", "alice"))).toBe(1);
    expect(await live).toEqual({ kind: "tooSoon" });
  });

  it("does not stay blocked when the startup replay fails", async () => {
    service.waitForStartup(Promise.reject(new Error("discord is down")));
    await service.handleMessage(message("alice", start), DELAY);
    expect(lastMessages.get("guild")?.authorId).toBe("alice");
    service.waitForStartup(Promise.resolve());
  });

  it("awards the previous author and reports their new score", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    const result = await service.handleMessage(
      message("bob", at(DELAY)),
      DELAY
    );

    expect(result).toEqual(point(1));
    expect(scores.get(key("guild", "alice"))).toBe(1);
    expect(lastMessages.get("guild")?.authorId).toBe("bob");
  });

  it("records the point in the history, dated by the message that awarded it", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("bob", at(DELAY + 90)), DELAY);

    expect(points).toEqual([
      {
        id: 1,
        guildId: "guild",
        userId: "alice",
        heldSeconds: DELAY + 90,
        awardedAt: at(DELAY + 90),
      },
    ]);
  });

  it("records nothing when no point is scored", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("bob", at(60)), DELAY);

    expect(points).toEqual([]);
  });

  it("increments an existing score", async () => {
    scores.set(key("guild", "alice"), 41);
    await service.handleMessage(message("alice", start), DELAY);
    const result = await service.handleMessage(
      message("bob", at(DELAY)),
      DELAY
    );

    expect(result).toEqual(point(42));
  });

  it("keeps the original message when its author posts again", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("alice", at(60)), DELAY);
    const result = await service.handleMessage(
      message("bob", at(DELAY)),
      DELAY
    );

    expect(result).toEqual(point(1));
  });

  it("replaces the last message without scoring when the reply is too soon", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    const result = await service.handleMessage(message("bob", at(60)), DELAY);

    expect(result).toEqual({ kind: "tooSoon" });
    expect(scores.size).toBe(0);
    expect(lastMessages.get("guild")?.authorId).toBe("bob");
  });

  it("does not let two simultaneous messages both score off the same one", async () => {
    await service.handleMessage(message("alice", start), DELAY);

    const results = await Promise.all([
      service.handleMessage(message("bob", at(DELAY)), DELAY),
      service.handleMessage(message("carol", at(DELAY)), DELAY),
    ]);

    expect(results).toEqual([point(1), { kind: "tooSoon" }]);
    expect(scores.get(key("guild", "alice"))).toBe(1);
  });

  it("keeps processing a guild after a failed message", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    vi.spyOn(
      prisma.fourHourGameLastMessage,
      "findUnique"
    ).mockRejectedValueOnce(new Error("database unavailable"));

    await expect(
      service.handleMessage(message("bob", at(DELAY)), DELAY)
    ).rejects.toThrow("database unavailable");

    const result = await service.handleMessage(
      message("carol", at(DELAY)),
      DELAY
    );
    expect(result).toEqual(point(1));
  });

  it("keeps the newest message when an older one is processed after it", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("bob", at(61)), DELAY);

    const result = await service.handleMessage(message("carol", at(60)), DELAY);

    expect(result).toEqual({ kind: "outdated" });
    expect(lastMessages.get("guild")?.authorId).toBe("bob");
  });

  it("does not award a message left in the previous game channel", async () => {
    await service.handleMessage(
      message("alice", start, { channelId: "old" }),
      DELAY
    );

    const result = await service.handleMessage(
      message("bob", at(DELAY)),
      DELAY
    );

    expect(result).toEqual({ kind: "first" });
    expect(scores.size).toBe(0);
    expect(lastMessages.get("guild")?.channelId).toBe("game");
  });

  it("keeps guilds independent", async () => {
    await service.handleMessage(
      message("alice", start, { guildId: "g1" }),
      DELAY
    );
    const result = await service.handleMessage(
      message("bob", at(DELAY), { guildId: "g2" }),
      DELAY
    );

    expect(result).toEqual({ kind: "first" });
  });
});

describe("FourHourGameService.getLeaderboard", () => {
  it("ranks players by score and leaves out those at zero", async () => {
    scores.set(key("guild", "alice"), 2);
    scores.set(key("guild", "bob"), 0);
    scores.set(key("guild", "carol"), 5);
    scores.set(key("other", "dave"), 9);

    expect(await service.getLeaderboard("guild", 10)).toEqual([
      { userId: "carol", score: 5, rank: 1 },
      { userId: "alice", score: 2, rank: 2 },
    ]);
  });

  it("gives a later page its ranks, and counts the ranked players", async () => {
    for (let index = 1; index <= 12; index++) {
      scores.set(
        key("guild", `p${String(index).padStart(2, "0")}`),
        100 - index
      );
    }
    scores.set(key("guild", "zero"), 0);

    expect(await service.getLeaderboard("guild", 10, 10)).toEqual([
      { userId: "p11", score: 89, rank: 11 },
      { userId: "p12", score: 88, rank: 12 },
    ]);
    expect(await service.countPlayers("guild")).toBe(12);
  });
});

describe("FourHourGameService.getRank", () => {
  beforeEach(() => {
    scores.set(key("guild", "alice"), 5);
    scores.set(key("guild", "bob"), 3);
    scores.set(key("guild", "carol"), 3);
    scores.set(key("guild", "dave"), 1);
    scores.set(key("guild", "erin"), 0);
    scores.set(key("other", "zack"), 9);
  });

  it.each([
    ["alice", 1],
    ["bob", 2],
    ["carol", 3],
    ["dave", 4],
  ])("ranks %s at %d among the players who scored", async (userId, rank) => {
    expect(await service.getRank("guild", userId)).toEqual({
      rank,
      total: 4,
    });
  });

  it("matches the leaderboard order", async () => {
    const leaderboard = await service.getLeaderboard("guild", 10);
    const ranks = await Promise.all(
      leaderboard.map((entry) => service.getRank("guild", entry.userId))
    );

    expect(ranks.map((r) => r?.rank)).toEqual(leaderboard.map((e) => e.rank));
  });

  it("returns null for a player without a score", async () => {
    expect(await service.getRank("guild", "nobody")).toBeNull();
    expect(await service.getRank("guild", "erin")).toBeNull();
  });
});

describe("FourHourGameService.setScore", () => {
  it("creates then updates a score", async () => {
    expect(await service.setScore("guild", "alice", 3)).toBe("created");
    expect(await service.setScore("guild", "alice", 7)).toBe("updated");
    expect(scores.get(key("guild", "alice"))).toBe(7);
  });

  it("refuses a score below 1, unset being the way to remove one", async () => {
    await expect(service.setScore("guild", "alice", 0)).rejects.toThrow(
      RangeError
    );
    expect(scores.has(key("guild", "alice"))).toBe(false);
  });

  it("waits for the other writes of the server", async () => {
    let release!: () => void;
    const busy = resync(
      "guild",
      "game",
      {
        latest: () =>
          new Promise((resolve) => {
            release = () => resolve([]);
          }),
        since: async () => [],
      },
      DELAY
    );

    const set = service.setScore("guild", "alice", 3);
    await sleep(10);
    expect(scores.has(key("guild", "alice"))).toBe(false);

    release();
    await Promise.all([busy, set]);
    expect(scores.get(key("guild", "alice"))).toBe(3);
  });
});

describe("FourHourGameService history removal", () => {
  const seed = (guildId: string, userId: string) =>
    points.push({
      id: points.length + 1,
      guildId,
      userId,
      heldSeconds: DELAY,
      awardedAt: start,
    });

  beforeEach(() => {
    scores.set(key("guild", "alice"), 2);
    seed("guild", "alice");
    seed("guild", "bob");
    seed("other", "alice");
  });

  it("deletes the member's history with their score", async () => {
    expect(await service.deleteScore("guild", "alice")).toBe(true);

    expect(points.map((row) => `${row.guildId}:${row.userId}`)).toEqual([
      "guild:bob",
      "other:alice",
    ]);
  });

  it("deletes the history when the score is removed", async () => {
    expect(await service.deleteScore("guild", "alice")).toBe(true);

    expect(
      points.some((row) => row.guildId === "guild" && row.userId === "alice")
    ).toBe(false);
  });

  it("keeps the history when the score is set to another value", async () => {
    expect(await service.setScore("guild", "alice", 10)).toBe("updated");

    expect(points).toHaveLength(3);
  });

  it("forgets the member's score, history and standing message", async () => {
    lastMessages.set("guild", message("alice", start));
    lastMessages.set("other", message("alice", start, { guildId: "other" }));

    await service.forgetMember("guild", "alice");

    expect(scores.has(key("guild", "alice"))).toBe(false);
    expect(points.map((row) => `${row.guildId}:${row.userId}`)).toEqual([
      "guild:bob",
      "other:alice",
    ]);
    expect(lastMessages.has("guild")).toBe(false);
    expect(lastMessages.get("other")?.authorId).toBe("alice");
  });

  it("keeps the standing message of another member when forgetting one", async () => {
    lastMessages.set("guild", message("bob", start));

    await service.forgetMember("guild", "alice");

    expect(lastMessages.get("guild")?.authorId).toBe("bob");
  });
});

describe("FourHourGameService.getProfile", () => {
  const now = new Date("2026-10-12T12:00:00Z");

  it("returns null for a member without a score", async () => {
    expect(await service.getProfile("guild", "nobody", now)).toBeNull();
  });

  it("combines the score, the rank and the history of the guild", async () => {
    scores.set(key("guild", "alice"), 7);
    scores.set(key("guild", "bob"), 9);
    const award = (userId: string, iso: string, heldSeconds = DELAY) =>
      points.push({
        id: points.length + 1,
        guildId: "guild",
        userId,
        heldSeconds,
        awardedAt: new Date(iso),
      });
    award("bob", "2026-10-03T10:00:00Z");
    award("alice", "2026-10-03T10:00:00Z");
    award("alice", "2026-10-01T10:00:00Z");
    award("alice", "2026-09-30T10:00:00Z", 30_000);
    award("bob", "2026-10-02T10:00:00Z");
    points.push({
      id: points.length + 1,
      guildId: "other",
      userId: "zack",
      heldSeconds: DELAY,
      awardedAt: new Date("2026-10-04T10:00:00Z"),
    });

    expect(await service.getProfile("guild", "alice", now)).toEqual({
      score: 7,
      rank: 2,
      total: 2,
      monthPoints: 2,
      bestHoldSeconds: 30_000,
      currentStreak: 1,
      bestStreak: 2,
      lastPointAt: new Date("2026-10-03T10:00:00Z"),
      dailyPoints: 0,
      dailyRank: null,
    });
  });

  it("caps the month's points at a score lowered by an admin", async () => {
    scores.set(key("guild", "alice"), 1);
    points.push(
      {
        id: points.length + 1,
        guildId: "guild",
        userId: "alice",
        heldSeconds: DELAY,
        awardedAt: new Date("2026-10-01T10:00:00Z"),
      },
      {
        id: points.length + 2,
        guildId: "guild",
        userId: "alice",
        heldSeconds: DELAY,
        awardedAt: new Date("2026-10-02T10:00:00Z"),
      }
    );

    expect(await service.getProfile("guild", "alice", now)).toMatchObject({
      score: 1,
      monthPoints: 1,
    });
  });

  it("leaves history values empty for a score set before the history existed", async () => {
    scores.set(key("guild", "alice"), 12);

    expect(await service.getProfile("guild", "alice", now)).toEqual({
      score: 12,
      rank: 1,
      total: 1,
      monthPoints: 0,
      bestHoldSeconds: null,
      currentStreak: 0,
      bestStreak: 0,
      lastPointAt: null,
      dailyPoints: 0,
      dailyRank: null,
    });
  });
});

describe("FourHourGameService.resetRound", () => {
  it("forgets the guild's last message so a stale one cannot score", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(
      message("alice", start, { guildId: "other" }),
      DELAY
    );

    await service.resetRound("guild");
    const result = await service.handleMessage(
      message("bob", at(DELAY * 10)),
      DELAY
    );

    expect(result).toEqual({ kind: "first" });
    expect(scores.size).toBe(0);
    expect(lastMessages.has("other")).toBe(true);
  });

  it("forgets the days not closed yet, but keeps the closed ones visible", async () => {
    closedDays.set("guild", "2026-10-13");
    for (const day of ["2026-10-13", "2026-10-14"]) {
      dailyBests.set(key("guild", day), {
        guildId: "guild",
        day,
        userId: "alice",
        heldSeconds: 3600,
      });
    }
    const revision = service.getRevision("guild");

    await service.resetRound("guild", new Date("2026-11-20T12:00:00+01:00"));

    expect([...dailyBests.keys()]).toEqual([key("guild", "2026-10-13")]);
    expect(closedDays.get("guild")).toBe("2026-11-19");
    expect(service.getRevision("guild")).toBeGreaterThan(revision);
    expect(await service.getDailyStandings("guild")).toEqual([
      { userId: "alice", score: 1, rank: 1 },
    ]);
    expect(await service.deleteScore("guild", "alice")).toBe(true);
  });
});

describe("FourHourGameService deletions and resync", () => {
  const latest = (authorId: string, sentAt: Date) => async () => ({
    messageId: `${authorId}-${sentAt.getTime()}`,
    authorId,
    sentAt,
  });
  const messagesOf = (entries: [authorId: string, sentAt: Date][]) =>
    entries.map(([authorId, sentAt]) => ({
      messageId: `${authorId}-${sentAt.getTime()}`,
      authorId,
      sentAt,
    }));
  const history = (...entries: [authorId: string, sentAt: Date][]) => {
    const read = async () => messagesOf(entries);
    return { latest: vi.fn(read), since: vi.fn(read) };
  };
  const paris = (iso: string) => new Date(`${iso}+02:00`);

  it("falls back to the channel's real last message when the stored one is deleted", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("bob", at(60)), DELAY);

    const handled = await service.handleDeletion(
      "guild",
      "game",
      [`bob-${at(60).getTime()}`],
      latest("alice", start)
    );

    expect(handled).toBe(true);
    expect(lastMessages.get("guild")?.authorId).toBe("alice");
    const result = await service.handleMessage(
      message("carol", at(DELAY)),
      DELAY
    );
    expect(result).toEqual(point(1));
  });

  it("ignores deletions of messages other than the stored last one", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    const fetchLatest = vi.fn(latest("bob", at(1)));

    const handled = await service.handleDeletion(
      "guild",
      "game",
      ["some-other-message"],
      fetchLatest
    );

    expect(handled).toBe(false);
    expect(fetchLatest).not.toHaveBeenCalled();
    expect(lastMessages.get("guild")?.authorId).toBe("alice");
  });

  it("ignores deletions in another channel", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    const id = `alice-${start.getTime()}`;

    expect(
      await service.handleDeletion(
        "guild",
        "elsewhere",
        [id],
        latest("bob", start)
      )
    ).toBe(false);
  });

  it("forgets the round when no player message is left in the channel", async () => {
    await service.handleMessage(message("alice", start), DELAY);

    await service.handleDeletion(
      "guild",
      "game",
      [`alice-${start.getTime()}`],
      async () => null
    );

    expect(lastMessages.has("guild")).toBe(false);
  });

  it("credits the replaced message's hold on resync", async () => {
    await service.handleMessage(
      message("zed", paris("2026-10-14T08:00:00")),
      DELAY
    );
    await service.handleMessage(
      message("alice", paris("2026-10-14T09:00:00")),
      DELAY
    );

    await resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T08:00:00")],
        ["alice", paris("2026-10-14T09:00:00")],
        ["bob", paris("2026-10-14T22:00:00")]
      ),
      DELAY
    );
    const closed = await service.closeDays(
      "guild",
      "game",
      paris("2026-10-15T08:00:00")
    );

    expect(closed).toEqual([
      { day: "2026-10-14", userId: "alice", heldSeconds: 13 * 3600 },
    ]);
  });

  it("counts the hold from a stored message older than the open days, across its author's series", async () => {
    closedDays.set("guild", "2026-10-14");
    await service.handleMessage(
      message("alice", paris("2026-10-14T23:00:00")),
      DELAY
    );
    // The reading starts at midnight and stops on alice's repost of 23:30,
    // in the same series: the series still started at 23:00.
    const points = await resync(
      "guild",
      "game",
      history(
        ["alice", paris("2026-10-14T23:30:00")],
        ["bob", paris("2026-10-15T03:10:00")]
      ),
      DELAY,
      paris("2026-10-15T09:00:00")
    );

    expect(points).toEqual([
      expect.objectContaining({
        winnerId: "alice",
        heldSeconds: 4 * 3600 + 10 * 60,
      }),
    ]);
  });

  it("credits nobody for the period a page limit kept the reading from", async () => {
    closedDays.set("guild", "2026-10-14");
    await service.handleMessage(
      message("alice", paris("2026-10-14T23:00:00")),
      DELAY
    );
    // The page limit stopped the reading at alice's message of 10:00, well
    // after midnight: nothing tells how long her old one held before.
    const points = await resync(
      "guild",
      "game",
      history(
        ["alice", paris("2026-10-15T10:00:00")],
        ["bob", paris("2026-10-15T12:00:00")]
      ),
      DELAY,
      paris("2026-10-15T13:00:00")
    );

    expect(points).toEqual([]);
  });

  it("pages back through a long downtime to the stored message", async () => {
    const stored = paris("2026-10-14T08:00:00");
    await service.handleMessage(message("alice", stored), DELAY);
    // 150 messages from bob after alice's, beyond Discord's 100 per page.
    const all = [
      { author: "alice", at: stored.getTime() },
      ...Array.from({ length: 150 }, (_, i) => ({
        author: "bob",
        at: stored.getTime() + 5 * 3600 * 1000 + i * 1000,
      })),
    ].map(({ author, at: when }) => ({
      id: `${author}-${when}`,
      author: { id: author, bot: false },
      system: false,
      createdTimestamp: when,
      createdAt: new Date(when),
    }));
    const fetch = vi.fn(
      async ({ limit, before }: { limit: number; before?: string }) => {
        const beforeAt = all.find((m) => m.id === before)?.createdTimestamp;
        const older = all.filter(
          (m) => beforeAt === undefined || m.createdTimestamp < beforeAt
        );
        const page = older.slice(-limit).reverse();
        return new Map(page.map((m) => [m.id, m]));
      }
    );
    const channel = { messages: { fetch } } as unknown as TextBasedChannel;

    const points = await resync(
      "guild",
      "game",
      {
        latest: () => channelHistoryService.fetchPlayerMessages(channel),
        since: (since) =>
          channelHistoryService.fetchPlayerMessagesSince(channel, since),
      },
      DELAY,
      paris("2026-10-14T20:00:00")
    );

    expect(fetch.mock.calls.length).toBeGreaterThan(1);
    expect(points).toEqual([
      expect.objectContaining({ winnerId: "alice", heldSeconds: 5 * 3600 }),
    ]);
    expect(lastMessages.get("guild")?.authorId).toBe("bob");
  });

  it("keeps the stored message on resync when only its author posted since", async () => {
    await service.handleMessage(
      message("zed", paris("2026-10-14T08:00:00")),
      DELAY
    );
    await service.handleMessage(
      message("alice", paris("2026-10-14T09:00:00")),
      DELAY
    );

    await resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T08:00:00")],
        ["alice", paris("2026-10-14T09:00:00")],
        ["alice", paris("2026-10-14T09:30:00")]
      ),
      DELAY
    );
    const closed = await service.closeDays(
      "guild",
      "game",
      paris("2026-10-15T08:00:00")
    );

    expect(lastMessages.get("guild")?.sentAt).toEqual(
      paris("2026-10-14T09:00:00")
    );
    expect(closed).toEqual([
      { day: "2026-10-14", userId: "alice", heldSeconds: 15 * 3600 },
    ]);
  });

  it("never moves the stored message back to an older run of its author", async () => {
    await service.handleMessage(
      message("zed", paris("2026-10-14T07:00:00")),
      DELAY
    );
    await service.handleMessage(
      message("alice", paris("2026-10-14T08:00:00")),
      DELAY
    );
    await service.handleMessage(
      message("bob", paris("2026-10-14T09:00:00")),
      DELAY
    );
    await service.handleMessage(
      message("alice", paris("2026-10-14T10:00:00")),
      DELAY
    );

    await resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T07:00:00")],
        ["alice", paris("2026-10-14T08:00:00")],
        ["alice", paris("2026-10-14T10:00:00")]
      ),
      DELAY
    );
    const result = await service.handleMessage(
      message("carol", paris("2026-10-14T12:30:00")),
      DELAY
    );

    expect(result.kind).not.toBe("point");
    expect(scores.size).toBe(0);
  });

  it("credits nobody for a period the reading could not reach", async () => {
    await service.handleMessage(
      message("alice", paris("2026-10-14T08:00:00")),
      DELAY
    );

    // The page limit stopped the reading at 12:00: alice's message was not
    // read, and who held between 08:00 and 12:00 is unknown.
    await resync(
      "guild",
      "game",
      history(
        ["bob", paris("2026-10-14T12:00:00")],
        ["carol", paris("2026-10-14T13:00:00")]
      ),
      DELAY
    );

    expect(dailyBests.get(key("guild", "2026-10-14"))).toMatchObject({
      userId: "bob",
      heldSeconds: 3600,
    });
    expect(lastMessages.get("guild")?.authorId).toBe("carol");
  });

  it("stores the standing message after an unread period even without a hand-over", async () => {
    await service.handleMessage(
      message("alice", paris("2026-10-14T08:00:00")),
      DELAY
    );

    await resync(
      "guild",
      "game",
      history(
        ["bob", paris("2026-10-14T12:00:00")],
        ["bob", paris("2026-10-14T12:30:00")]
      ),
      DELAY
    );

    expect(dailyBests.size).toBe(0);
    expect(lastMessages.get("guild")).toMatchObject({
      authorId: "bob",
      sentAt: paris("2026-10-14T12:00:00"),
    });
  });

  it("reads back to the stored message, however many were posted since", async () => {
    await service.handleMessage(
      message("alice", paris("2026-10-14T08:00:00")),
      DELAY
    );
    const fetchHistory = history(
      ["alice", paris("2026-10-14T08:00:00")],
      ["bob", paris("2026-10-14T09:00:00")],
      ["carol", paris("2026-10-14T13:00:00")]
    );

    await resync(
      "guild",
      "game",
      fetchHistory,
      DELAY,
      paris("2026-10-14T14:00:00")
    );

    expect(fetchHistory.since).toHaveBeenCalledWith(
      paris("2026-10-14T08:00:00")
    );
    expect(dailyBests.get(key("guild", "2026-10-14"))).toMatchObject({
      userId: "bob",
      heldSeconds: 4 * 3600,
    });
    expect(lastMessages.get("guild")?.authorId).toBe("carol");
  });

  it("reads back no further than the start of the oldest open day", async () => {
    closedDays.set("guild", "2026-10-13");
    await service.handleMessage(
      message("alice", paris("2026-10-12T20:00:00")),
      DELAY
    );
    const fetchHistory = history(
      ["bob", paris("2026-10-13T23:00:00")],
      ["carol", paris("2026-10-14T02:00:00")]
    );

    await resync(
      "guild",
      "game",
      fetchHistory,
      DELAY,
      paris("2026-10-14T10:00:00")
    );

    expect(fetchHistory.since).toHaveBeenCalledWith(
      paris("2026-10-14T00:00:00")
    );
    expect(dailyBests.get(key("guild", "2026-10-14"))).toMatchObject({
      userId: "bob",
      heldSeconds: 2 * 3600,
    });
    expect(lastMessages.get("guild")?.authorId).toBe("carol");
  });

  it("replays every hand-over missed while down", async () => {
    await service.handleMessage(
      message("zed", paris("2026-10-14T09:00:00")),
      DELAY
    );
    await service.handleMessage(
      message("alice", paris("2026-10-14T10:00:00")),
      DELAY
    );

    await resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T09:00:00")],
        ["alice", paris("2026-10-14T10:00:00")],
        ["bob", paris("2026-10-14T10:30:00")],
        ["alice", paris("2026-10-14T11:30:00")]
      ),
      DELAY
    );
    expect(dailyBests.get(key("guild", "2026-10-14"))?.userId).toBe("zed");
    const result = await service.handleMessage(
      message("carol", paris("2026-10-14T14:05:00")),
      DELAY
    );

    expect(lastMessages.get("guild")?.authorId).toBe("carol");
    expect(result.kind).not.toBe("point");
    expect(scores.size).toBe(0);
  });

  it("keeps the hold cut by a reply even when its author posted again", async () => {
    await service.handleMessage(
      message("zed", paris("2026-10-14T09:00:00")),
      DELAY
    );
    await service.handleMessage(
      message("alice", paris("2026-10-14T10:00:00")),
      DELAY
    );

    await resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T09:00:00")],
        ["alice", paris("2026-10-14T10:00:00")],
        ["bob", paris("2026-10-14T15:00:00")],
        ["alice", paris("2026-10-14T15:00:30")],
        ["carol", paris("2026-10-14T20:00:00")]
      ),
      DELAY
    );
    const closed = await service.closeDays(
      "guild",
      "game",
      paris("2026-10-15T08:00:00")
    );

    expect(closed).toEqual([
      { day: "2026-10-14", userId: "alice", heldSeconds: 5 * 3600 },
    ]);
  });

  it("falls back to the standing message when the stored one was deleted while down", async () => {
    await service.handleMessage(message("zed", start), DELAY);
    await service.handleMessage(message("alice", at(60)), DELAY);

    await resync("guild", "game", history(["zed", start]), DELAY);

    expect(lastMessages.get("guild")).toMatchObject({
      authorId: "zed",
      sentAt: start,
    });
  });

  it("scores the 4h points of the replies seen while down, and returns them", async () => {
    await service.handleMessage(message("zed", start), DELAY);

    // zed held 5h before alice replied, alice 1h before bob: one point.
    const caughtUp = await resync(
      "guild",
      "game",
      history(["zed", start], ["alice", at(5 * 3600)], ["bob", at(6 * 3600)]),
      DELAY
    );

    expect(caughtUp).toEqual([
      {
        winnerId: "zed",
        score: 1,
        heldSeconds: 5 * 3600,
        heldSince: start,
        countedFrom: start,
      },
    ]);
    expect(scores.get(key("guild", "zed"))).toBe(1);
    expect(points).toEqual([
      expect.objectContaining({
        userId: "zed",
        heldSeconds: 5 * 3600,
        awardedAt: at(5 * 3600),
      }),
    ]);
  });

  it("writes the caught-up points and the new last message in one transaction", async () => {
    await service.handleMessage(message("zed", start), DELAY);
    const spy = vi.spyOn(prisma, "$transaction");
    const writes: [string, boolean][] = [];
    const watch = <T extends object>(
      model: T,
      method: keyof T,
      name: string
    ) => {
      const original = (model[method] as (...args: never[]) => unknown).bind(
        model
      );
      return vi.spyOn(model, method as never).mockImplementation(((
        ...args: never[]
      ) => {
        writes.push([name, transaction.open]);
        return original(...args);
      }) as never);
    };
    const writeSpies = [
      watch(prisma.fourHourGameScore, "upsert", "score"),
      watch(prisma.fourHourGamePoint, "create", "point"),
      watch(prisma.fourHourGameLastMessage, "upsert", "last"),
    ];

    // Two points: zed held 5h, then alice 5h, before bob.
    const caughtUp = await resync(
      "guild",
      "game",
      history(["zed", start], ["alice", at(5 * 3600)], ["bob", at(10 * 3600)]),
      DELAY
    );

    expect(caughtUp.map(({ winnerId, score }) => [winnerId, score])).toEqual([
      ["zed", 1],
      ["alice", 1],
    ]);
    // Score and point for each, then the last message: all or nothing.
    expect(spy).toHaveBeenCalledOnce();
    expect(writes).toEqual([
      ["score", true],
      ["point", true],
      ["score", true],
      ["point", true],
      ["last", true],
    ]);
    expect(lastMessages.get("guild")?.authorId).toBe("bob");
    // alice's point restarted the count: deleting bob's reply live would put
    // her message back with it, not with zed's, already paid for.
    expect(lastMessages.get("guild")?.scoringFrom).toEqual(at(10 * 3600));
    spy.mockRestore();
    for (const write of writeSpies) {
      write.mockRestore();
    }
  });

  it("writes the best hold of each replayed day once, the first to reach it", async () => {
    closedDays.set("guild", "2026-10-13");
    await service.handleMessage(
      message("zed", paris("2026-10-14T08:00:00")),
      DELAY
    );
    const upsert = vi.spyOn(prisma.fourHourGameDailyBest, "upsert");

    // zed 1h, alice 3h, bob 3h too: alice reached it first.
    await resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T08:00:00")],
        ["alice", paris("2026-10-14T09:00:00")],
        ["bob", paris("2026-10-14T12:00:00")],
        ["carol", paris("2026-10-14T15:00:00")]
      ),
      DELAY,
      paris("2026-10-14T16:00:00")
    );

    expect(upsert).toHaveBeenCalledOnce();
    expect(dailyBests.get(key("guild", "2026-10-14"))).toMatchObject({
      userId: "alice",
      heldSeconds: 3 * 3600,
    });
    upsert.mockRestore();
  });

  it("reads the best holds of every replayed day in one query", async () => {
    closedDays.set("guild", "2026-10-13");
    await service.handleMessage(
      message("zed", paris("2026-10-14T08:00:00")),
      DELAY
    );
    const findMany = vi.spyOn(prisma.fourHourGameDailyBest, "findMany");

    await resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T08:00:00")],
        ["alice", paris("2026-10-15T09:00:00")],
        ["bob", paris("2026-10-16T12:00:00")]
      ),
      DELAY,
      paris("2026-10-16T16:00:00")
    );

    const dayQueries = findMany.mock.calls.filter(
      ([args]) => "in" in (args as { where: { day: object } }).where.day
    );
    expect(dayQueries).toHaveLength(1);
    expect(dailyBests.get(key("guild", "2026-10-15"))).toMatchObject({
      userId: "alice",
    });
    findMany.mockRestore();
  });

  it("waits for every day's write before letting the guild's next task run", async () => {
    closedDays.set("guild", "2026-10-13");
    await service.handleMessage(
      message("zed", paris("2026-10-14T08:00:00")),
      DELAY
    );
    let release!: () => void;
    const upsert = vi
      .spyOn(prisma.fourHourGameDailyBest, "upsert")
      .mockRejectedValueOnce(new Error("database down"))
      .mockImplementationOnce(
        () =>
          new Promise(
            (resolve) => (release = () => resolve({} as never))
          ) as never
      );
    let settled = false;

    const replay = resync(
      "guild",
      "game",
      history(
        ["zed", paris("2026-10-14T08:00:00")],
        ["alice", paris("2026-10-15T09:00:00")],
        ["bob", paris("2026-10-16T12:00:00")]
      ),
      DELAY,
      paris("2026-10-16T16:00:00")
    ).then(
      () => (settled = true),
      () => (settled = true)
    );
    await vi.waitFor(() =>
      expect(upsert.mock.calls.length).toBeGreaterThanOrEqual(2)
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The second day's write is still running: the replay must wait for it.
    expect(settled).toBe(false);
    release();
    await replay;
    upsert.mockRestore();
  });

  it("does not score twice for a message back in place after the reply that scored is deleted", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("bob", at(5 * 3600)), DELAY);
    expect(scores.get(key("guild", "alice"))).toBe(1);

    await service.handleDeletion(
      "guild",
      "game",
      [`bob-${at(5 * 3600).getTime()}`],
      latest("alice", start)
    );
    // alice's message is back, but its time before the point already scored.
    const again = await service.handleMessage(
      message("bob", at(5 * 3600 + 60)),
      DELAY
    );

    expect(again.kind).toBe("tooSoon");
    expect(scores.get(key("guild", "alice"))).toBe(1);
  });

  it("lets a message back in place score for the time it holds after the last point", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("bob", at(5 * 3600)), DELAY);
    await service.handleDeletion(
      "guild",
      "game",
      [`bob-${at(5 * 3600).getTime()}`],
      latest("alice", start)
    );

    const result = await service.handleMessage(
      message("carol", at(9 * 3600)),
      DELAY
    );

    expect(result).toMatchObject({
      kind: "point",
      winnerId: "alice",
      heldSeconds: 4 * 3600,
    });
    expect(scores.get(key("guild", "alice"))).toBe(2);
  });

  it("does not score again on replay for a message back in place after the reply that scored", async () => {
    await service.handleMessage(message("alice", start), DELAY);
    await service.handleMessage(message("bob", at(5 * 3600)), DELAY);

    // bob's reply was deleted while down; carol replied an hour later.
    const caughtUp = await resync(
      "guild",
      "game",
      history(["alice", start], ["carol", at(6 * 3600)]),
      DELAY
    );

    expect(caughtUp).toEqual([]);
    expect(scores.get(key("guild", "alice"))).toBe(1);
    expect(lastMessages.get("guild")?.authorId).toBe("carol");
  });

  it("starts the 4h count of a message taken up on restart from that restart", async () => {
    // Nothing stored yet: zed's message of three days ago is taken up.
    await resync(
      "guild",
      "game",
      history(["zed", at(-3 * 24 * 3600)]),
      DELAY,
      start
    );

    const reply = await service.handleMessage(message("alice", at(60)), DELAY);

    expect(reply.kind).toBe("tooSoon");
    expect(scores.has(key("guild", "zed"))).toBe(false);
  });

  // A guild that comes back can wait in its queue behind the startup replay.
  it("counts a message taken up from when its queued replay runs, not from when it was queued", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(start);
      let release!: () => void;
      const ahead = service.syncRound("guild", async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return null;
      });
      const queued = resync(
        "guild",
        "game",
        history(["zed", at(-3 * 24 * 3600)]),
        DELAY
      );
      vi.setSystemTime(at(600));
      while (!release) {
        await Promise.resolve();
      }
      release();
      await ahead;
      await queued;

      expect(lastMessages.get("guild")?.scoringFrom).toEqual(at(600));
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts the count again from the first message of a new game channel", async () => {
    await service.handleMessage(
      message("alice", start, { channelId: "old" }),
      DELAY
    );
    await service.handleMessage(message("bob", at(60)), DELAY);
    expect(lastMessages.get("guild")?.scoringFrom).toEqual(at(60));

    const soon = await service.handleMessage(message("carol", at(3600)), DELAY);
    expect(soon.kind).toBe("tooSoon");
    const late = await service.handleMessage(
      message("dave", at(3600 + DELAY)),
      DELAY
    );
    expect(late).toMatchObject({ kind: "point", winnerId: "carol" });
  });

  it("forgets the stored message when no player message is left after a restart", async () => {
    await service.handleMessage(message("alice", start), DELAY);

    // Every player message was deleted while down: none can hold the
    // channel, as after a live deletion of the last one.
    await resync("guild", "game", history(), DELAY);

    expect(lastMessages.has("guild")).toBe(false);
  });

  it("replays the replies that followed a message deleted while down", async () => {
    await service.handleMessage(message("zed", start), DELAY);
    await service.handleMessage(message("alice", at(60)), DELAY);

    // alice's message is deleted while down: like a live deletion, zed's
    // message is back in place, and bob then carol replied to it.
    await resync(
      "guild",
      "game",
      history(["zed", start], ["bob", at(7200)], ["carol", at(10800)]),
      DELAY
    );

    expect([...dailyBests.values()]).toEqual([
      expect.objectContaining({ userId: "zed", heldSeconds: 7200 }),
    ]);
    expect(lastMessages.get("guild")?.authorId).toBe("carol");
  });

  it("credits nothing on resync for a message stored in another channel", async () => {
    await service.handleMessage(
      message("alice", start, { channelId: "old" }),
      DELAY
    );

    await resync("guild", "game", history(["bob", at(3600)]), DELAY);

    expect(dailyBests.size).toBe(0);
    expect(lastMessages.get("guild")?.authorId).toBe("bob");
  });

  it("starts counting on the first startup, not on the day of a reply missed while down", async () => {
    lastMessages.set("guild", {
      guildId: "guild",
      channelId: "game",
      messageId: "old",
      authorId: "alice",
      sentAt: paris("2026-10-10T09:00:00"),
    });

    await resync(
      "guild",
      "game",
      history(["bob", paris("2026-10-11T09:00:00")]),
      DELAY,
      paris("2026-10-14T10:00:00")
    );

    expect(closedDays.get("guild")).toBe("2026-10-13");
    expect(dailyBests.size).toBe(0);
  });

  it("replaces the stored last message with the channel's real one on resync", async () => {
    await service.handleMessage(message("alice", start), DELAY);

    await resync("guild", "game", history(["dave", at(3600)]), DELAY);

    expect(lastMessages.get("guild")).toMatchObject({
      channelId: "game",
      authorId: "dave",
      sentAt: at(3600),
    });
  });
});

describe("FourHourGameService.getRevision", () => {
  it("changes whenever a score of the guild changes, and only then", async () => {
    const guildId = "rev-guild";
    const initial = service.getRevision(guildId);

    await service.handleMessage(message("alice", start, { guildId }), DELAY);
    await service.handleMessage(message("bob", at(60), { guildId }), DELAY);
    expect(service.getRevision(guildId)).toBe(initial);

    await service.handleMessage(
      message("carol", at(60 + DELAY), { guildId }),
      DELAY
    );
    const afterPoint = service.getRevision(guildId);
    expect(afterPoint).toBeGreaterThan(initial);

    await service.setScore(guildId, "alice", 4);
    const afterSet = service.getRevision(guildId);
    expect(afterSet).toBeGreaterThan(afterPoint);

    await service.deleteScore(guildId, "nobody");
    expect(service.getRevision(guildId)).toBe(afterSet);
    await service.deleteScore(guildId, "alice");
    expect(service.getRevision(guildId)).toBeGreaterThan(afterSet);
  });
});

describe("daily points", () => {
  const HOUR = 3600;
  const paris = (iso: string) => new Date(`${iso}+02:00`);
  const send = (authorId: string, iso: string) =>
    service.handleMessage(message(authorId, paris(iso)), DELAY);
  const best = (day: string) => dailyBests.get(key("guild", day));
  const seedDailyBest = (day: string, userId: string) =>
    dailyBests.set(key("guild", day), {
      guildId: "guild",
      day,
      userId,
      heldSeconds: HOUR,
    });

  it("keeps the longest hold of the day, even below the delay", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T09:00:00");
    await send("carol", "2026-10-14T11:30:00");
    await send("alice", "2026-10-14T12:00:00");

    expect(best("2026-10-14")).toEqual({
      guildId: "guild",
      day: "2026-10-14",
      userId: "bob",
      heldSeconds: 2.5 * HOUR,
    });
  });

  it("keeps the first holder on a tie", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T09:00:00");
    await send("carol", "2026-10-14T10:00:00");

    expect(best("2026-10-14")?.userId).toBe("alice");
  });

  it("counts a hold that also scored a 4h point", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T13:00:00");

    expect(best("2026-10-14")).toMatchObject({
      userId: "alice",
      heldSeconds: 5 * HOUR,
    });
  });

  it("splits a hold at Paris midnight", async () => {
    await send("alice", "2026-10-14T22:00:00");
    await send("bob", "2026-10-15T03:00:00");

    expect(best("2026-10-14")?.heldSeconds).toBe(2 * HOUR);
    expect(best("2026-10-15")?.heldSeconds).toBe(3 * HOUR);
  });

  it("counts nothing for days before the game started tracking them", async () => {
    await send("alice", "2026-10-12T08:00:00");
    closedDays.clear();
    await send("bob", "2026-10-14T09:00:00");

    expect([...dailyBests.keys()]).toEqual([key("guild", "2026-10-14")]);
  });

  it("closes yesterday with the message still standing at midnight", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T09:00:00");
    await send("carol", "2026-10-14T20:00:00");

    const closed = await service.closeDays(
      "guild",
      "game",
      paris("2026-10-15T00:00:05")
    );

    expect(closed).toEqual([
      { day: "2026-10-14", userId: "bob", heldSeconds: 11 * HOUR },
    ]);
    expect(closedDays.get("guild")).toBe("2026-10-14");

    await send("alice", "2026-10-15T09:00:00");
    expect(best("2026-10-14")?.userId).toBe("bob");
    expect(best("2026-10-15")).toMatchObject({
      userId: "carol",
      heldSeconds: 9 * HOUR,
    });
  });

  it("gives the day to the message standing at midnight when it held longest", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T09:00:00");

    const closed = await service.closeDays(
      "guild",
      "game",
      paris("2026-10-15T00:00:00")
    );

    expect(closed).toEqual([
      { day: "2026-10-14", userId: "bob", heldSeconds: 15 * HOUR },
    ]);
  });

  it("ignores a standing message from another channel", async () => {
    await send("alice", "2026-10-14T08:00:00");

    expect(
      await service.closeDays("guild", "other", paris("2026-10-15T00:00:00"))
    ).toEqual([]);
    expect(closedDays.get("guild")).toBe("2026-10-14");
  });

  it("closes a day only once", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T09:00:00");
    const now = paris("2026-10-15T00:00:00");

    await service.closeDays("guild", "game", now);
    expect(await service.closeDays("guild", "game", now)).toEqual([]);
  });

  it("refreshes the cached images when it closes a day", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T09:00:00");
    const revision = service.getRevision("guild");

    await service.closeDays("guild", "game", paris("2026-10-15T00:00:00"));

    expect(service.getRevision("guild")).toBeGreaterThan(revision);
  });

  it("still reports a 4h point when its daily hold cannot be recorded", async () => {
    await send("alice", "2026-10-14T08:00:00");
    const findMany = vi
      .spyOn(prisma.fourHourGameDailyBest, "findMany")
      .mockRejectedValueOnce(new Error("database down"));

    const result = await send("bob", "2026-10-14T13:00:00");

    findMany.mockRestore();
    expect(result).toMatchObject({ kind: "point", winnerId: "alice" });
  });

  it("still plays the 4h game when the daily state cannot be read", async () => {
    await send("alice", "2026-10-14T08:00:00");
    const findUnique = vi
      .spyOn(prisma.fourHourGameDailyState, "findUnique")
      .mockRejectedValueOnce(new Error("database down"));

    const result = await send("bob", "2026-10-14T13:00:00");

    findUnique.mockRestore();
    expect(result).toMatchObject({ kind: "point", winnerId: "alice" });
    expect(lastMessages.get("guild")?.authorId).toBe("bob");
  });

  it("returns nothing when another process closed the day first", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await send("bob", "2026-10-14T09:00:00");
    const updateMany = vi
      .spyOn(prisma.fourHourGameDailyState, "updateMany")
      .mockResolvedValueOnce({ count: 0 });

    expect(
      await service.closeDays("guild", "game", paris("2026-10-15T00:00:00"))
    ).toEqual([]);
    updateMany.mockRestore();
  });

  it("does not credit the previous channel's message when the game moves", async () => {
    await send("alice", "2026-10-14T08:00:00");
    await service.handleMessage(
      message("bob", paris("2026-10-14T12:00:00"), { channelId: "new" }),
      DELAY
    );

    expect(dailyBests.size).toBe(0);
  });

  it("starts with today on a guild that never played", async () => {
    expect(
      await service.closeDays("guild", "game", paris("2026-10-15T00:00:00"))
    ).toEqual([]);
    expect(closedDays.get("guild")).toBe("2026-10-14");
  });

  it("closes every day missed while the bot was down", async () => {
    await send("alice", "2026-10-13T20:00:00");

    const closed = await service.closeDays(
      "guild",
      "game",
      paris("2026-10-15T10:00:00")
    );

    expect(closed).toEqual([
      { day: "2026-10-13", userId: "alice", heldSeconds: 4 * HOUR },
      { day: "2026-10-14", userId: "alice", heldSeconds: 24 * HOUR },
    ]);
  });

  it("ranks players by closed daily points only", async () => {
    closedDays.set("guild", "2026-10-14");
    seedDailyBest("2026-10-12", "bob");
    seedDailyBest("2026-10-13", "alice");
    seedDailyBest("2026-10-14", "bob");
    seedDailyBest("2026-10-15", "alice");

    expect(await service.getDailyStandings("guild")).toEqual([
      { userId: "bob", score: 2, rank: 1 },
      { userId: "alice", score: 1, rank: 2 },
    ]);
    expect(await service.getDailyRank("guild", "alice")).toEqual({
      score: 1,
      rank: { rank: 2, total: 2 },
    });
    expect(await service.getDailyRank("guild", "carol")).toEqual({
      score: 0,
      rank: null,
    });
  });

  it("ranks players as they stood at the end of a given day", async () => {
    closedDays.set("guild", "2026-10-14");
    seedDailyBest("2026-10-12", "bob");
    seedDailyBest("2026-10-13", "alice");
    seedDailyBest("2026-10-14", "alice");

    expect(await service.getDailyStandings("guild", "2026-10-13")).toEqual([
      { userId: "alice", score: 1, rank: 1 },
      { userId: "bob", score: 1, rank: 2 },
    ]);
    expect(await service.getDailyStandings("guild", "2026-10-20")).toEqual([
      { userId: "alice", score: 2, rank: 1 },
      { userId: "bob", score: 1, rank: 2 },
    ]);
    expect(await service.getDailyRank("guild", "bob", "2026-10-13")).toEqual({
      score: 1,
      rank: { rank: 2, total: 2 },
    });
    expect(await service.getDailyRank("guild", "bob", "2026-10-12")).toEqual({
      score: 1,
      rank: { rank: 1, total: 1 },
    });
  });

  it("returns a profile for a player with only daily points", async () => {
    closedDays.set("guild", "2026-10-14");
    seedDailyBest("2026-10-14", "alice");

    expect(await service.getProfile("guild", "alice")).toMatchObject({
      score: 0,
      dailyPoints: 1,
      dailyRank: { rank: 1, total: 1 },
    });
  });

  it("removes daily points with the score", async () => {
    closedDays.set("guild", "2026-10-14");
    seedDailyBest("2026-10-14", "alice");

    expect(await service.deleteScore("guild", "alice")).toBe(true);
    expect(dailyBests.size).toBe(0);
  });

  it("reports nothing removed when only today's unclosed best was cleared", async () => {
    closedDays.set("guild", "2026-10-14");
    seedDailyBest("2026-10-15", "alice");

    expect(await service.deleteScore("guild", "alice")).toBe(false);
    expect(dailyBests.size).toBe(0);
  });
});

// Invited back (guildCreate), or back after a Discord outage or a new gateway
// session (guildAvailable): the same catch-up.
describe.each(["guildCreate", "guildAvailable"] as const)(
  "a guild back through %s",
  (event) => {
    const HOUR = 3600;
    const paris = (iso: string) => new Date(`${iso}+02:00`);
    const module = {
      id: "four-hour-game",
    } as unknown as Module<FourHourGameConfigSchema>;

    // The game channel as Discord shows it, every message on one page.
    function gameChannel(entries: [authorId: string, iso: string][]) {
      const messages = entries.map(([authorId, iso]) => {
        const sentAt = paris(iso);
        return {
          id: `${authorId}-${sentAt.getTime()}`,
          author: { id: authorId, bot: false },
          system: false,
          createdTimestamp: sentAt.getTime(),
          createdAt: sentAt,
        };
      });
      const nobody = async () => {
        throw new Error("Unknown Member");
      };
      return {
        id: "game",
        isTextBased: () => true,
        isDMBased: () => false,
        isSendable: () => true,
        send: vi.fn(async () => undefined),
        messages: {
          fetch: vi.fn(async () => new Map(messages.map((m) => [m.id, m]))),
        },
        guild: {
          members: { fetch: nobody },
          client: { users: { fetch: nobody } },
        },
      };
    }

    function invitedBack(channel: ReturnType<typeof gameChannel>) {
      getConfigForModuleIn.mockResolvedValue({
        get: (name: string) => (name === "delay" ? DELAY : channel),
        t: (name: string) => name,
        locale: "fr",
      });
      const listener = guildReturnListeners(module).find(
        (declared) => declared.eventType === event
      )!;
      return listener.execute({ id: "guild" } as Guild, undefined);
    }

    beforeEach(() => {
      vi.clearAllMocks();
      getModuleStateFromGuildIdIn.mockResolvedValue({ activated: true });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(paris("2026-10-15T09:00:00"));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("catches up the absence before the next live message, as after a downtime", async () => {
      await service.handleMessage(
        message("alice", paris("2026-10-13T20:00:00")),
        DELAY
      );
      // The bot is away; bob then carol reply meanwhile.
      const channel = gameChannel([
        ["alice", "2026-10-13T20:00:00"],
        ["bob", "2026-10-14T02:00:00"],
        ["carol", "2026-10-14T12:00:00"],
      ]);

      const caughtUp = invitedBack(channel);
      const live = service.handleMessage(
        message("dave", paris("2026-10-15T09:00:00")),
        DELAY
      );
      await caughtUp;

      expect(
        announcePoint.mock.calls.map(([, point, , options]) => [
          point.winnerId,
          point.heldSeconds,
          options,
        ])
      ).toEqual([
        ["alice", 6 * HOUR, { caughtUp: true }],
        ["bob", 10 * HOUR, { caughtUp: true }],
      ]);
      expect(closedDays.get("guild")).toBe("2026-10-14");
      expect(dailyBests.get(key("guild", "2026-10-13"))).toMatchObject({
        userId: "alice",
        heldSeconds: 4 * HOUR,
      });
      expect(dailyBests.get(key("guild", "2026-10-14"))).toMatchObject({
        userId: "carol",
        heldSeconds: 12 * HOUR,
      });
      expect(channel.send).toHaveBeenCalledTimes(2);
      // Carol held the channel until dave, not alice since before the absence.
      expect(await live).toMatchObject({
        kind: "point",
        winnerId: "carol",
        heldSeconds: 21 * HOUR,
      });
      // The missed days are closed once: midnight finds nothing left.
      expect(await service.closeDays("guild", "game")).toEqual([]);
    });

    // A guild unavailable when the bot got ready is synced at startup, then
    // again when it comes back.
    it("scores and announces nothing twice when caught up again", async () => {
      await service.handleMessage(
        message("alice", paris("2026-10-13T20:00:00")),
        DELAY
      );
      const channel = gameChannel([
        ["alice", "2026-10-13T20:00:00"],
        ["bob", "2026-10-14T02:00:00"],
        ["carol", "2026-10-14T12:00:00"],
      ]);
      await invitedBack(channel);
      const points = announcePoint.mock.calls.length;
      const sent = channel.send.mock.calls.length;

      await invitedBack(channel);

      expect(announcePoint).toHaveBeenCalledTimes(points);
      expect(channel.send).toHaveBeenCalledTimes(sent);
      expect(lastMessages.get("guild")?.authorId).toBe("carol");
    });

    it("still closes the missed days when the replay fails, as at startup", async () => {
      await service.handleMessage(
        message("alice", paris("2026-10-13T20:00:00")),
        DELAY
      );
      const channel = gameChannel([]);
      channel.messages.fetch.mockRejectedValue(new Error("Missing Access"));

      await invitedBack(channel);

      expect(closedDays.get("guild")).toBe("2026-10-14");
      expect(channel.send).toHaveBeenCalledTimes(2);
    });

    // The round sync already logs it; the listener failing too would log
    // the same cause twice, the second time without its context.
    it("reports a failed activation lookup once, through the round sync", async () => {
      getModuleStateFromGuildIdIn.mockRejectedValue(new Error("database down"));
      const channel = gameChannel([["alice", "2026-10-13T20:00:00"]]);

      await expect(invitedBack(channel)).resolves.toBeUndefined();

      expect(channel.messages.fetch).not.toHaveBeenCalled();
      expect(channel.send).not.toHaveBeenCalled();
    });

    it("leaves a guild where the module is off as it is", async () => {
      getModuleStateFromGuildIdIn.mockResolvedValue({ activated: false });
      await service.handleMessage(
        message("alice", paris("2026-10-13T20:00:00")),
        DELAY
      );
      const channel = gameChannel([
        ["alice", "2026-10-13T20:00:00"],
        ["bob", "2026-10-14T02:00:00"],
      ]);

      await invitedBack(channel);

      expect(channel.messages.fetch).not.toHaveBeenCalled();
      expect(channel.send).not.toHaveBeenCalled();
      expect(announcePoint).not.toHaveBeenCalled();
      expect(lastMessages.get("guild")?.authorId).toBe("alice");
      expect(closedDays.get("guild")).toBe("2026-10-12");
    });
  }
);
