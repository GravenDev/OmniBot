import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  sleep: vi.fn((): Promise<void> => new Promise(() => {})),
  activated: vi.fn(async (_module: string): Promise<string[]> => []),
  accounts: vi.fn(),
  latestRollDate: vi.fn(),
  saveRolls: vi.fn(),
  fetchUserRolls: vi.fn(),
  left: new Set<string>(),
}));

vi.mock("node:timers/promises", () => ({ setTimeout: mocks.sleep }));
vi.mock("#lib/runtime/logger.js", () => ({ loggerMaker: () => mocks.logger }));
vi.mock("#core/guild-modules/services/module.service.js", () => ({
  default: { getActivatedGuildIds: mocks.activated },
}));
vi.mock("./store.service.js", () => ({
  default: {
    accounts: mocks.accounts,
    latestRollDate: mocks.latestRollDate,
    saveRolls: mocks.saveRolls,
  },
}));
vi.mock("./api.service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api.service.js")>()),
  default: { fetchUserRolls: mocks.fetchUserRolls },
}));

import type { Client } from "discord.js";
import { RngdleUserNotFoundError } from "./api.service.js";
import sync, { FullSyncCooldownError } from "./sync.service.js";

const MINUTE = 60_000;
const NOW = new Date("2026-03-10T12:00:00Z");

function accountsOf(guildId: string, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    guildId,
    userId: `u${i}`,
    username: `user${i}`,
  }));
}

// The bot is on every guild but those of `left`.
const client = {
  guilds: {
    cache: {
      get: (id: string) =>
        mocks.left.has(id) ? undefined : { id, available: true },
    },
  },
} as unknown as Client;

const tick = () => new Promise((resolve) => setImmediate(resolve));

let guild = 0;
let guildId: string;

beforeEach(() => {
  guildId = `g${++guild}`;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.sleep.mockClear();
  mocks.accounts.mockReset().mockResolvedValue(accountsOf(guildId, 2));
  mocks.latestRollDate.mockReset().mockResolvedValue(null);
  mocks.saveRolls.mockReset().mockResolvedValue({ inserted: 1, updated: 2 });
  mocks.fetchUserRolls.mockReset().mockResolvedValue([]);
  mocks.activated.mockReset().mockResolvedValue([]);
  mocks.left.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("refreshAccount", () => {
  it("downloads one account's new rolls and lets its errors through", async () => {
    const [account] = accountsOf(guildId, 1);
    const rolls = [{ id: "r1" }];
    const latest = new Date("2026-03-09T20:00:00Z");
    mocks.latestRollDate.mockResolvedValue(latest);
    mocks.fetchUserRolls.mockResolvedValue(rolls);

    await sync.refreshAccount(account!);

    expect(mocks.fetchUserRolls).toHaveBeenCalledWith("user0", latest);
    expect(mocks.saveRolls).toHaveBeenCalledWith(account, rolls);

    mocks.fetchUserRolls.mockRejectedValue(new Error("down"));
    await expect(sync.refreshAccount(account!)).rejects.toThrow("down");
  });
});

describe("syncGuild", () => {
  it("aggregates the report and counts failures without stopping the other accounts", async () => {
    mocks.accounts.mockResolvedValue(accountsOf(guildId, 3));
    mocks.fetchUserRolls.mockImplementation(async (username: string) => {
      if (username === "user0") throw new RngdleUserNotFoundError(username);
      if (username === "user1") throw new Error("boom");
      return [];
    });

    expect(await sync.syncGuild(guildId)).toEqual({
      accounts: 3,
      inserted: 1,
      updated: 2,
      failed: 2,
    });
  });

  it("fetches only what is newer than the latest stored roll", async () => {
    const latest = new Date("2026-03-09T20:00:00Z");
    mocks.latestRollDate.mockResolvedValue(latest);

    await sync.syncGuild(guildId);

    expect(mocks.fetchUserRolls).toHaveBeenCalledWith("user0", latest);
  });

  it("skips accounts whose latest roll is today (UTC), unless the sync is full", async () => {
    mocks.latestRollDate.mockResolvedValue(new Date("2026-03-10T00:00:00Z"));

    expect(await sync.syncGuild(guildId)).toMatchObject({
      inserted: 0,
      updated: 0,
    });
    expect(mocks.fetchUserRolls).not.toHaveBeenCalled();

    await sync.syncGuild(guildId, true);
    expect(mocks.fetchUserRolls).toHaveBeenCalledWith("user0", null);
  });

  it("limits a guild to 4 parallel fetches", async () => {
    mocks.accounts.mockResolvedValue(accountsOf(guildId, 10));
    let active = 0;
    let peak = 0;
    mocks.fetchUserRolls.mockImplementation(async () => {
      peak = Math.max(peak, ++active);
      await tick();
      active -= 1;
      return [];
    });

    await sync.syncGuild(guildId);

    expect(mocks.fetchUserRolls).toHaveBeenCalledTimes(10);
    expect(peak).toBe(4);
  });

  it("reuses the pending sync of a guild", async () => {
    const first = sync.syncGuild(guildId);
    const second = sync.syncGuild(guildId);

    expect(second).toBe(first);
    await first;
    expect(mocks.accounts).toHaveBeenCalledTimes(1);
  });

  it("rejects a second full sync within 15 minutes, per guild, with the retry date", async () => {
    await sync.syncGuild(guildId, true);
    vi.setSystemTime(NOW.getTime() + 14 * MINUTE);

    const error = await sync.syncGuild(guildId, true).catch((err) => err);
    expect(error).toBeInstanceOf(FullSyncCooldownError);
    expect(error.retryAt).toEqual(new Date(NOW.getTime() + 15 * MINUTE));
    await expect(
      sync.syncGuild(`${guildId}-other`, true)
    ).resolves.toBeDefined();

    vi.setSystemTime(NOW.getTime() + 15 * MINUTE);
    await expect(sync.syncGuild(guildId, true)).resolves.toBeDefined();
  });
});

describe("syncAll", () => {
  it("syncs only the guilds where the module is activated and sums their reports", async () => {
    const other = `${guildId}-b`;
    mocks.activated.mockResolvedValue([guildId, other]);

    const report = await sync.syncAll(client);

    expect(mocks.activated).toHaveBeenCalledWith("rngdle");
    expect(mocks.accounts.mock.calls.map(([id]) => id)).toEqual([
      guildId,
      other,
    ]);
    expect(report).toEqual({ accounts: 4, inserted: 4, updated: 8, failed: 0 });
  });

  it("syncs the other guilds when one guild's sync fails, then reports the failure", async () => {
    const other = `${guildId}-b`;
    mocks.activated.mockResolvedValue([guildId, other]);
    mocks.accounts.mockImplementation(async (id: string) => {
      if (id === guildId) {
        throw new Error("database down");
      }
      return accountsOf(id, 2);
    });

    await expect(sync.syncAll(client)).rejects.toThrow(
      `Sync failed | guildIds = ${guildId}`
    );

    expect(mocks.accounts.mock.calls.map(([id]) => id)).toEqual([
      guildId,
      other,
    ]);
    expect(mocks.fetchUserRolls).toHaveBeenCalledTimes(2);
    expect(mocks.logger.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      `Guild sync failed | guildId = ${guildId}`
    );
  });
  it("does not sync a guild the bot left", async () => {
    const gone = `${guildId}-gone`;
    mocks.activated.mockResolvedValue([gone, guildId]);
    mocks.left.add(gone);

    await sync.syncAll(client);

    expect(mocks.accounts.mock.calls.map(([id]) => id)).toEqual([guildId]);
  });
  // The scores of a guild the bot left would otherwise stay those of the
  // old table: a full sync runs once, when the table changes.
  it("still downloads again the rolls of a guild the bot left on a full sync", async () => {
    const gone = `${guildId}-gone`;
    mocks.activated.mockResolvedValue([gone, guildId]);
    mocks.left.add(gone);

    await sync.syncAll(client, true);

    expect(mocks.accounts.mock.calls.map(([id]) => id)).toEqual([
      gone,
      guildId,
    ]);
  });
});

describe("refreshIfStale", () => {
  it("syncs when stale and not again within 5 minutes", async () => {
    await sync.refreshIfStale(guildId);
    await sync.refreshIfStale(guildId);
    expect(mocks.accounts).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW.getTime() + 5 * MINUTE);
    await sync.refreshIfStale(guildId);
    expect(mocks.accounts).toHaveBeenCalledTimes(2);
  });

  it("joins a sync that is still running instead of starting another", async () => {
    let release!: () => void;
    mocks.fetchUserRolls.mockReturnValue(
      new Promise((resolve) => (release = () => resolve([])))
    );
    const running = sync.syncGuild(guildId);
    vi.setSystemTime(NOW.getTime() + 6 * MINUTE);

    const refresh = sync.refreshIfStale(guildId);
    await tick();
    release();
    await Promise.all([running, refresh]);

    expect(mocks.accounts).toHaveBeenCalledTimes(1);
  });

  it("never waits more than 10 seconds for a slow sync", async () => {
    mocks.fetchUserRolls.mockReturnValue(new Promise(() => {}));
    mocks.sleep.mockResolvedValueOnce(undefined);

    await sync.refreshIfStale(guildId);

    expect(mocks.sleep.mock.calls[0]).toContain(10_000);
  });

  it("resolves even when the sync fails", async () => {
    mocks.accounts.mockRejectedValue(new Error("db down"));

    await expect(sync.refreshIfStale(guildId)).resolves.toBeUndefined();
  });
});
