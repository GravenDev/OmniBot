import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  upsert: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("#lib/runtime/database.js", () => ({
  default: {
    chessAccount: {
      findMany: mocks.findMany,
      findUnique: mocks.findUnique,
      upsert: mocks.upsert,
      deleteMany: mocks.deleteMany,
    },
  },
}));

import accountStore from "./account.service.js";

describe("ChessAccountService", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads linked accounts for a user and ignores unknown platforms", async () => {
    mocks.findMany.mockResolvedValueOnce([
      { platform: "lichess", username: "Alice" },
      { platform: "chesscom", username: "Bob" },
      { platform: "other", username: "Ignored" },
    ]);

    expect(await accountStore.getForUser("u1")).toEqual({
      lichess: "Alice",
      chesscom: "Bob",
    });
  });

  it("gets, links, unlinks and removes user accounts", async () => {
    mocks.findUnique.mockResolvedValueOnce({ username: "Alice" });
    expect(await accountStore.get("u1", "lichess")).toBe("Alice");

    mocks.findUnique.mockResolvedValueOnce(null);
    expect(await accountStore.get("u1", "chesscom")).toBeNull();

    await accountStore.link("u1", "lichess", "Alice2");
    expect(mocks.upsert).toHaveBeenCalledWith({
      where: { userId_platform: { userId: "u1", platform: "lichess" } },
      create: {
        userId: "u1",
        platform: "lichess",
        username: "Alice2",
        isVerified: false,
      },
      update: { username: "Alice2", isVerified: false },
    });

    await accountStore.link("u1", "lichess", "Alice2", true);
    expect(mocks.upsert).toHaveBeenLastCalledWith({
      where: { userId_platform: { userId: "u1", platform: "lichess" } },
      create: {
        userId: "u1",
        platform: "lichess",
        username: "Alice2",
        isVerified: true,
      },
      update: { username: "Alice2", isVerified: true },
    });

    mocks.deleteMany.mockResolvedValueOnce({ count: 1 });
    expect(await accountStore.unlink("u1", "lichess")).toBe(true);

    mocks.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await accountStore.unlink("u1", "chesscom")).toBe(false);

    await accountStore.removeUser("u1");
    expect(mocks.deleteMany).toHaveBeenLastCalledWith({
      where: { userId: "u1" },
    });
  });
});
