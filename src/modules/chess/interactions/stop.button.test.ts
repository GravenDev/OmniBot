import { PermissionFlagsBits } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveGame } from "#modules/chess/live/types.js";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  unwatch: vi.fn(),
  stopShown: vi.fn(
    (shown: unknown, draw: (shown: unknown) => Promise<unknown>) => draw(shown)
  ),
  liveMessage: vi.fn(async () => ({ marker: "stopped" })),
  replyEphemeral: vi.fn(),
  info: vi.fn(),
}));

vi.mock("#modules/chess/services/live-store.service.js", () => ({
  default: { get: mocks.get, unwatch: mocks.unwatch },
}));
vi.mock("#modules/chess/services/watcher.service.js", () => ({
  default: { stopShown: mocks.stopShown },
}));
vi.mock("#modules/chess/live/views.js", () => ({
  liveMessage: mocks.liveMessage,
}));
vi.mock("#modules/chess/views.js", () => ({
  editable: (message: unknown) => message,
}));
vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#lib/runtime/logger.js", () => ({
  loggerMaker: () => ({ info: mocks.info, error: vi.fn() }),
}));

const { default: stopButton } = await import("./stop.button.js");

const t = ((key: string) => key) as never;
const config = { t } as never;
const game = {
  id: "watch-id",
  guildId: "guild",
  ownerId: "owner",
  moves: ["e2e4", "e7e5", "g1f3", "b8c6"],
} as LiveGame;

function click(userId: string, canManage = false) {
  return {
    user: { id: userId },
    memberPermissions: {
      has: (flag: bigint) =>
        canManage && flag === PermissionFlagsBits.ManageMessages,
    },
    deferUpdate: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(game);
});

describe("stop watch button", () => {
  it("lets the member who started the watch stop it", async () => {
    const event = click("owner");
    await stopButton.execute(event as never, ["watch-id"], config);

    expect(mocks.unwatch).toHaveBeenCalledWith("watch-id");
    expect(mocks.stopShown).toHaveBeenCalledWith(game, expect.any(Function));
    expect(mocks.liveMessage).toHaveBeenCalledWith(game, t, 4, false, {
      stoppedBy: "owner",
    });
    // Acknowledged before the board is redrawn: Discord waits 3 s at most.
    expect(event.deferUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.liveMessage.mock.invocationCallOrder[0]!
    );
    expect(event.editReply).toHaveBeenCalledWith({ marker: "stopped" });
  });

  it("lets a moderator who manages messages stop it", async () => {
    const event = click("moderator", true);
    await stopButton.execute(event as never, ["watch-id"], config);
    expect(mocks.unwatch).toHaveBeenCalledWith("watch-id");
  });

  it("logs who stopped the watch", async () => {
    await stopButton.execute(
      click("moderator", true) as never,
      ["watch-id"],
      config
    );

    expect(mocks.info).toHaveBeenCalledWith(
      "Chess watch stopped | gameId = watch-id | guildId = guild | by = moderator"
    );
  });

  it("refuses any other member", async () => {
    const event = click("someone");
    await stopButton.execute(event as never, ["watch-id"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      event,
      "live.stopNotAllowed"
    );
    expect(mocks.unwatch).not.toHaveBeenCalled();
  });

  it("answers when the watch is already over", async () => {
    mocks.get.mockResolvedValue(null);
    const event = click("owner");
    await stopButton.execute(event as never, ["watch-id"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(event, "error.expired");
  });

  it("tells the member when the watch could not be stopped", async () => {
    mocks.unwatch.mockRejectedValueOnce(new Error("database down"));
    const event = click("owner");

    await stopButton.execute(event as never, ["watch-id"], config);

    // The row is still there: the watch goes on, and the member knows it.
    expect(mocks.stopShown).not.toHaveBeenCalled();
    expect(event.editReply).not.toHaveBeenCalled();
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(event, "live.stopFailed");
    expect(mocks.info).not.toHaveBeenCalled();
  });
});
