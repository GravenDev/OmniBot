import { Collection, MessageFlags } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";
import type { ClashReport } from "#modules/clash-of-code/api.js";

const mocks = vi.hoisted(() => ({
  fetchClashReport: vi.fn(),
  store: {
    isKnown: vi.fn(),
    watch: vi.fn(),
    watchedGames: vi.fn(),
    abandon: vi.fn(),
    importReport: vi.fn(),
  },
  activated: vi.fn(),
  activatedGuildIds: vi.fn(),
}));

vi.mock("./codingame.service.js", () => ({
  default: { fetchClashReport: mocks.fetchClashReport },
}));
vi.mock("./store.service.js", () => ({ default: mocks.store }));
vi.mock("./views.service.js", () => ({
  default: { resultImage: vi.fn(async () => Buffer.from("png")) },
}));
vi.mock("#core/guild-modules/services/module.service.js", () => ({
  default: {
    getModuleStateFromGuildIdIn: async () => ({
      activated: mocks.activated(),
    }),
    getActivatedGuildIds: mocks.activatedGuildIds,
  },
}));
vi.mock("#core/config/services/config.service.js", () => ({
  default: {
    getConfigForModuleIn: async () => ({
      t: (key: string, vars?: Record<string, unknown>) =>
        `${key} ${JSON.stringify(vars ?? {})}`,
    }),
  },
}));

import {
  ClashNotFoundError,
  ClashRateLimitedError,
} from "#modules/clash-of-code/api.js";
import watcher, {
  LOBBY_INTERVAL_MS,
  MAX_FAILURES,
  POLL_INTERVAL_MS,
  WATCH_DURATION_MS,
} from "./watcher.service.js";

const HANDLE = "a".repeat(40);

function report(overrides: Partial<ClashReport> = {}): ClashReport {
  return {
    handle: HANDLE,
    mode: "FASTEST",
    startedAt: new Date(0),
    started: true,
    finished: true,
    players: [
      {
        codingamerId: 1,
        nickname: "Ada_*",
        avatarId: null,
        rank: 1,
        score: 100,
        durationMs: 1,
        criterion: null,
        language: null,
      },
    ],
    ...overrides,
  };
}

const send = vi.fn(async () => ({}));
const removeReaction = vi.fn(async () => undefined);
const client = {
  user: { id: "bot" },
  guilds: {
    cache: new Collection([["guild-1", { id: "guild-1", available: true }]]),
  },
  channels: {
    fetch: vi.fn(async () => ({
      isSendable: () => true,
      send,
      messages: {
        fetch: async () => ({
          reactions: { resolve: () => ({ users: { remove: removeReaction } }) },
        }),
      },
    })),
  },
};

function linkMessage() {
  return {
    guildId: "guild-1",
    channelId: "chan-1",
    id: "msg-1",
    react: vi.fn(async () => undefined),
  };
}

async function watch(message = linkMessage()) {
  return watcher.watch(message as never, HANDLE);
}

beforeEach(() => {
  silenceLogs();
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.store.isKnown.mockResolvedValue(false);
  mocks.store.watch.mockResolvedValue("watching");
  mocks.store.abandon.mockResolvedValue(true);
  mocks.store.importReport.mockResolvedValue(true);
  mocks.store.watchedGames.mockResolvedValue([]);
  mocks.activated.mockReturnValue(true);
  mocks.activatedGuildIds.mockResolvedValue(["guild-1"]);
  watcher.attach(client as never, { id: "clash-of-code" } as never);
});

afterEach(() => {
  watcher.stopAll();
  vi.useRealTimers();
});

describe("watch", () => {
  it("ignores a game already over when its link is posted", async () => {
    mocks.fetchClashReport.mockResolvedValue(report());
    const message = linkMessage();
    await expect(watch(message)).resolves.toBe("finished");
    await vi.advanceTimersByTimeAsync(LOBBY_INTERVAL_MS);
    expect(mocks.store.watch).not.toHaveBeenCalled();
    expect(message.react).not.toHaveBeenCalled();
    expect(mocks.store.importReport).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("follows a game in progress and posts its result at the end", async () => {
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ finished: false }))
      .mockResolvedValueOnce(report());
    const message = linkMessage();
    await expect(watch(message)).resolves.toBe("watching");
    expect(message.react).toHaveBeenCalledWith("⏳");

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(mocks.store.importReport).toHaveBeenCalledWith(
      "guild-1",
      expect.objectContaining({ handle: HANDLE }),
      { channelId: "chan-1", messageId: "msg-1" }
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedMentions: { parse: [] },
        flags: MessageFlags.SuppressNotifications,
        reply: { messageReference: "msg-1", failIfNotExists: false },
        content: expect.stringContaining("Ada\\\\_\\\\*"),
      })
    );
    expect(removeReaction).toHaveBeenCalledWith("bot");
  });

  it("does nothing for a game the guild already knows", async () => {
    mocks.store.isKnown.mockResolvedValue(true);
    const message = linkMessage();
    await expect(watch(message)).resolves.toBe("known");
    await vi.advanceTimersByTimeAsync(LOBBY_INTERVAL_MS);
    expect(message.react).not.toHaveBeenCalled();
    expect(mocks.fetchClashReport).not.toHaveBeenCalled();
  });

  it("polls slowly in the lobby, faster once started, until the end", async () => {
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ started: false, finished: false }))
      .mockResolvedValueOnce(report({ finished: false }))
      .mockResolvedValueOnce(report());
    await watch();
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(LOBBY_INTERVAL_MS - 1);
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledOnce();
  });

  it("drops a game that ended without starting", async () => {
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ started: false, finished: false }))
      .mockResolvedValueOnce(report({ started: false }));
    await watch();
    await vi.advanceTimersByTimeAsync(LOBBY_INTERVAL_MS);
    expect(mocks.store.abandon).toHaveBeenCalledWith("guild-1", HANDLE);
    expect(mocks.store.importReport).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(removeReaction).toHaveBeenCalled();
  });

  it("ignores a game CodinGame does not know", async () => {
    mocks.fetchClashReport.mockRejectedValue(new ClashNotFoundError(HANDLE));
    const message = linkMessage();
    await expect(watch(message)).resolves.toBe("unknown");
    expect(mocks.store.watch).not.toHaveBeenCalled();
    expect(message.react).not.toHaveBeenCalled();
  });

  it("follows the game when CodinGame is down, and gives up after too many failures", async () => {
    mocks.fetchClashReport.mockRejectedValue(new Error("down"));
    await expect(watch()).resolves.toBe("watching");
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * MAX_FAILURES);
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(1 + MAX_FAILURES);
    expect(mocks.store.abandon).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(1 + MAX_FAILURES);
  });

  it("keeps a guild stopped when it is uninstalled while a link is checked", async () => {
    let answer!: (value: ClashReport) => void;
    mocks.fetchClashReport
      .mockImplementationOnce(
        () => new Promise<ClashReport>((resolve) => (answer = resolve))
      )
      .mockResolvedValue(report({ finished: false }));
    const watching = watch();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.fetchClashReport).toHaveBeenCalledOnce();

    watcher.stopGuild("guild-1");
    answer(report({ finished: false }));
    await watching;
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);

    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(1);
  });

  it("stops polling a guild's games once the module is uninstalled there", async () => {
    mocks.fetchClashReport.mockResolvedValue(report({ finished: false }));
    await watch();

    watcher.stopGuild("guild-1");
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);

    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(1);
  });

  it("does not re-arm a poll that was waiting on CodinGame during the uninstall", async () => {
    let answer!: (value: ClashReport) => void;
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ finished: false }))
      .mockImplementationOnce(
        () => new Promise<ClashReport>((resolve) => (answer = resolve))
      )
      .mockResolvedValue(report({ finished: false }));
    await watch();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    watcher.stopGuild("guild-1");
    answer(report({ finished: false }));
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);

    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(2);
  });

  it("stops a game re-armed by a resume that read the guild list before the uninstall", async () => {
    mocks.fetchClashReport.mockResolvedValue(report({ finished: false }));
    mocks.store.watchedGames.mockResolvedValue([
      {
        guildId: "guild-1",
        handle: HANDLE,
        channelId: "channel-1",
        messageId: "msg-1",
        watchUntil: new Date(Date.now() + POLL_INTERVAL_MS * 100),
      },
    ]);
    let listed!: (ids: string[]) => void;
    mocks.activatedGuildIds.mockReturnValueOnce(
      new Promise<string[]>((resolve) => (listed = resolve))
    );
    const resuming = watcher.resume();

    watcher.stopGuild("guild-1");
    mocks.activated.mockReturnValue(false);
    listed(["guild-1"]);
    await resuming;
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);

    expect(mocks.fetchClashReport).not.toHaveBeenCalled();
  });

  it("follows the guild's new games after a reinstall", async () => {
    mocks.fetchClashReport.mockResolvedValue(report({ finished: false }));
    watcher.stopGuild("guild-1");

    await watch();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(2);
  });

  it("does not count CodinGame's rate limits as failures, and waits as long as asked", async () => {
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ finished: false }))
      .mockRejectedValueOnce(new ClashRateLimitedError(HANDLE, 60_000));
    for (let i = 0; i < MAX_FAILURES; i++) {
      mocks.fetchClashReport.mockRejectedValueOnce(
        new ClashRateLimitedError(HANDLE, null)
      );
    }
    mocks.fetchClashReport.mockResolvedValue(report());
    await watch();

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000 - 1);
    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(
      1 + POLL_INTERVAL_MS * (MAX_FAILURES + 1)
    );

    expect(mocks.store.abandon).not.toHaveBeenCalled();
    expect(mocks.store.importReport).toHaveBeenCalledOnce();
  });

  it("waits no longer than the watch for a huge Retry-After", async () => {
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ finished: false }))
      .mockRejectedValueOnce(new ClashRateLimitedError(HANDLE, 3e9))
      .mockResolvedValue(report({ finished: false }));
    await watch();

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);

    expect(mocks.fetchClashReport).toHaveBeenCalledTimes(2);
  });

  it("stops watching a game that outlasts the watch", async () => {
    mocks.fetchClashReport.mockResolvedValue(report({ finished: false }));
    await watch();
    await vi.advanceTimersByTimeAsync(WATCH_DURATION_MS + POLL_INTERVAL_MS);
    expect(mocks.store.abandon).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it("posts nothing when the game was imported meanwhile", async () => {
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ finished: false }))
      .mockResolvedValue(report());
    mocks.store.importReport.mockResolvedValue(false);
    await watch();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(send).not.toHaveBeenCalled();
    expect(removeReaction).toHaveBeenCalled();
  });

  it("drops the game when the module was disabled meanwhile", async () => {
    mocks.fetchClashReport
      .mockResolvedValueOnce(report({ finished: false }))
      .mockResolvedValue(report());
    mocks.activated.mockReturnValue(false);
    await watch();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(mocks.store.importReport).not.toHaveBeenCalled();
    expect(mocks.store.abandon).toHaveBeenCalledOnce();
  });
});

describe("resume", () => {
  it("picks up the watched games of active guilds after a restart", async () => {
    mocks.fetchClashReport.mockResolvedValue(report());
    mocks.store.watchedGames.mockResolvedValue([
      {
        guildId: "guild-1",
        handle: HANDLE,
        channelId: "chan-1",
        messageId: "msg-1",
        watchUntil: new Date(Date.now() + WATCH_DURATION_MS),
      },
    ]);
    await expect(watcher.resume()).resolves.toBe(1);
    expect(mocks.store.watchedGames).toHaveBeenCalledWith(["guild-1"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledOnce();
  });

  it("leaves the games of a guild the bot left", async () => {
    mocks.activatedGuildIds.mockResolvedValue(["guild-1", "gone"]);

    await watcher.resume();

    expect(mocks.store.watchedGames).toHaveBeenCalledWith(["guild-1"]);
  });

  it("does not schedule a game twice", async () => {
    mocks.fetchClashReport.mockResolvedValue(report({ finished: false }));
    await watch();
    mocks.store.watchedGames.mockResolvedValue([
      {
        guildId: "guild-1",
        handle: HANDLE,
        channelId: "chan-1",
        messageId: "msg-1",
        watchUntil: new Date(Date.now() + WATCH_DURATION_MS),
      },
    ]);
    await expect(watcher.resume()).resolves.toBe(0);
  });
});
