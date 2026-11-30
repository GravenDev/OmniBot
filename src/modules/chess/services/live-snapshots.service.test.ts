import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveGame } from "#modules/chess/live/types.js";
import snapshots from "./live-snapshots.service.js";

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
  moves: ["d2d4", "e7e5"],
  finished: false,
  result: "unknown",
};

afterEach(() => {
  vi.useRealTimers();
});

describe("live snapshots", () => {
  it("gives a private copy its own id and keeps its moves", () => {
    const snapshot = snapshots.create(game, "member");

    expect(snapshot.id).not.toBe(game.id);
    expect(snapshots.get(snapshot.id)).toMatchObject({
      id: snapshot.id,
      moves: ["d2d4", "e7e5"],
    });
  });

  it("forgets a snapshot that is no longer browsed", () => {
    vi.useFakeTimers();
    const snapshot = snapshots.create(game, "member");

    vi.advanceTimersByTime(60 * 60 * 1000 + 1);

    expect(snapshots.get(snapshot.id)).toBeNull();
  });

  it("keeps a member's latest private copies only", () => {
    const first = snapshots.create(game, "busy-member");
    for (let i = 0; i < 5; i++) snapshots.create(game, "busy-member");

    expect(snapshots.get(first.id)).toBeNull();
    const other = snapshots.create(game, "other-member");
    expect(snapshots.get(other.id)).not.toBeNull();
  });

  it("keeps every copy while a member is under the limit", () => {
    const copies = Array.from({ length: 4 }, () =>
      snapshots.create(game, "steady-member")
    );
    snapshots.create(game, "steady-member");

    expect(copies.every((copy) => snapshots.get(copy.id))).toBe(true);
  });
});
