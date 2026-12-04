import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureRatingEmojis: vi.fn(async () => true),
  attach: vi.fn(),
  register: vi.fn(),
  forget: vi.fn(),
  stopGuild: vi.fn(),
  removeMember: vi.fn(async () => ["a"]),
  removeGuild: vi.fn(async () => ["a", "b"]),
  removeUser: vi.fn(async () => undefined),
  registerHandlers: vi.fn(() => ({})),
  tasks: vi.fn(() => [{ id: "sweep" }, { id: "resume" }]),
}));

vi.mock("#modules/chess/commands/chess.command.js", () => ({
  default: mocks.registerHandlers("command"),
}));
vi.mock("#modules/chess/services/rating-emojis.service.js", () => ({
  default: { ensure: mocks.ensureRatingEmojis },
}));
vi.mock("#modules/chess/interactions/account.button.js", () => ({
  default: mocks.registerHandlers("account"),
}));
vi.mock("#modules/chess/interactions/account.modal.js", () => ({
  default: mocks.registerHandlers("account-modal"),
}));
vi.mock("#modules/chess/interactions/action.button.js", () => ({
  default: mocks.registerHandlers("action"),
}));
vi.mock("#modules/chess/interactions/autoplay.button.js", () => ({
  default: { id: "autoplay-button" },
}));
vi.mock("#modules/chess/interactions/jump.modal.js", () => ({
  default: mocks.registerHandlers("jump"),
}));
vi.mock("#modules/chess/interactions/range.modal.js", () => ({
  default: mocks.registerHandlers("range"),
}));
vi.mock("#modules/chess/interactions/open.button.js", () => ({
  default: mocks.registerHandlers("open"),
}));
vi.mock("#modules/chess/services/account.service.js", () => ({
  default: { removeUser: mocks.removeUser },
}));
vi.mock("#modules/chess/services/autoplay.service.js", () => ({
  default: { stopGuild: mocks.stopGuild },
}));
vi.mock("#modules/chess/interactions/list.button.js", () => ({
  default: mocks.registerHandlers("list"),
}));
vi.mock("#modules/chess/interactions/nav.button.js", () => ({
  default: mocks.registerHandlers("nav"),
}));
vi.mock("#modules/chess/interactions/pgn.modal.js", () => ({
  default: mocks.registerHandlers("modal"),
}));
vi.mock("#modules/chess/interactions/pick.button.js", () => ({
  default: mocks.registerHandlers("pick"),
}));
vi.mock("#modules/chess/interactions/live.button.js", () => ({
  default: mocks.registerHandlers("live"),
}));
vi.mock("#modules/chess/interactions/watch.button.js", () => ({
  default: mocks.registerHandlers("watch"),
}));
vi.mock("#modules/chess/listeners/channel-delete.listener.js", () => ({
  default: mocks.registerHandlers("channel-delete"),
}));
vi.mock("#modules/chess/interactions/stop.button.js", () => ({
  default: mocks.registerHandlers("stop"),
}));
vi.mock("#modules/chess/services/watcher.service.js", () => ({
  default: { attach: mocks.attach, forget: mocks.forget },
}));
vi.mock("#modules/chess/services/live-store.service.js", () => ({
  default: {
    removeMember: mocks.removeMember,
    removeGuild: mocks.removeGuild,
  },
}));
vi.mock("./tasks.js", () => ({
  chessTasks: mocks.tasks,
}));

import chessModule from "./chess.module.js";

describe("chess module", () => {
  beforeEach(() => vi.clearAllMocks());

  it("describes the module for the core", () => {
    expect(chessModule).toMatchObject({
      id: "chess",
      name: "Chess",
      version: "1.0.0",
    });
    expect(chessModule.description).toMatch(/Lichess/);
  });

  it("loads the emojis, watcher and every declaration", async () => {
    const client = {} as never;
    const registry = { register: mocks.register } as never;

    await chessModule.onLoad?.(client, registry);

    expect(mocks.ensureRatingEmojis).toHaveBeenCalledWith(client);
    expect(mocks.attach).toHaveBeenCalledWith(client, chessModule);
    expect(mocks.register).toHaveBeenCalledTimes(18);
    // Sweeping in-memory sessions and resuming watches are not purges of
    // stored data: they run only where the module loaded.
    expect(mocks.register).toHaveBeenCalledWith({ id: "resume" });
    expect(mocks.register).toHaveBeenCalledWith({ id: "autoplay-button" });
    expect(chessModule.maintenanceTasks).toBeUndefined();
  });

  it("forgets a member's watches on /privacy delete", async () => {
    await chessModule.deleteMemberData?.("guild", "owner");
    expect(mocks.removeMember).toHaveBeenCalledWith("guild", "owner");
    expect(mocks.forget.mock.calls).toEqual([["a"]]);
    expect(mocks.removeUser).toHaveBeenCalledWith("owner");
  });

  it("deletes the linked accounts even when the watches cannot be removed", async () => {
    mocks.removeMember.mockRejectedValueOnce(new Error("db down"));

    await expect(
      chessModule.deleteMemberData?.("guild", "owner")
    ).rejects.toThrow("db down");
    expect(mocks.removeUser).toHaveBeenCalledWith("owner");
  });

  it("forgets the guild's watches when the module is disabled", async () => {
    await chessModule.onUninstall?.({} as never, { id: "guild" } as never);
    expect(mocks.removeGuild).toHaveBeenCalledWith("guild");
    expect(mocks.forget.mock.calls).toEqual([["a"], ["b"]]);
    expect(mocks.stopGuild).toHaveBeenCalledWith("guild");
  });

  it("still loads without its emojis, so /privacy delete keeps reaching it", async () => {
    mocks.ensureRatingEmojis.mockResolvedValueOnce(false);
    const registry = { register: mocks.register } as never;

    await expect(
      chessModule.onLoad?.({} as never, registry)
    ).resolves.toBeUndefined();
    expect(mocks.register).toHaveBeenCalledTimes(18);
  });
});
