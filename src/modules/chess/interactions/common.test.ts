import { describe, expect, it } from "vitest";
import { parseGame } from "#modules/chess/games/pgn.js";
import store from "#modules/chess/services/session.service.js";
import type { GameSummary } from "#modules/chess/types.js";
import { openBoard, openGame } from "./common.js";

function game(id: string, white: string, black: string): GameSummary {
  return {
    id,
    source: "lichess",
    white,
    black,
    result: "white",
    timeControl: "180+2",
    speed: "blitz",
    playedAt: null,
    url: null,
    pgn: "1. e4 e5 *",
  };
}

describe("openBoard", () => {
  it("derives the side from the requested player of the game", () => {
    const owner = {
      ownerId: "owner",
      mode: "report",
      side: "white",
      requestedPlayers: { lichess: "Alice" },
    } as const;
    const asWhite = game("g1", "Alice", "Bob");
    const asBlack = game("g2", "Carol", "Alice");

    expect(openBoard(owner, asWhite, parseGame(asWhite.pgn)!)).toMatchObject({
      side: "white",
      flipped: false,
      view: "report",
      ply: 0,
    });
    expect(openBoard(owner, asBlack, parseGame(asBlack.pgn)!)).toMatchObject({
      side: "black",
      flipped: true,
    });
  });

  it("keeps the explicit side when there is no requested player", () => {
    const pasted = game("g1", "Alice", "Bob");
    const board = openBoard(
      { ownerId: "owner", mode: "report", side: "black" },
      pasted,
      parseGame(pasted.pgn)!
    );

    expect(board.side).toBe("black");
    expect(board.flipped).toBe(false);
    expect(board.parsed?.steps).toHaveLength(2);
  });
});

describe("openGame", () => {
  it("gives every published board its own session, apart from the list", () => {
    const list = store.create("owner", "view", "white", [
      game("g1", "Alice", "Bob"),
      game("g2", "Carol", "Dave"),
    ]);

    const first = openGame(list, 0);
    const second = openGame(list, 1);

    expect(first?.id).not.toBe(second?.id);
    expect(first?.id).not.toBe(list.id);
    // Picking the second game leaves the first board on its own game.
    expect(store.get(first!.id)?.games[0]?.id).toBe("g1");
    expect(store.get(second!.id)?.games[0]?.id).toBe("g2");
    expect(store.get(first!.id)?.parsed).not.toBe(
      store.get(second!.id)?.parsed
    );
    expect(list.parsed).toBeUndefined();
  });

  it("keeps the owner, the mode and the requested player of the list", () => {
    const list = store.create(
      "owner",
      "report",
      "white",
      [game("g1", "Carol", "Alice")],
      { requestedPlayers: { lichess: "Alice" } }
    );

    const board = openGame(list, 0);

    expect(board).toMatchObject({
      ownerId: "owner",
      mode: "report",
      side: "black",
      flipped: true,
      requestedPlayers: { lichess: "Alice" },
    });
  });

  it("puts each site's linked account at the bottom of a merged list's board", () => {
    const onChessCom = {
      ...game("g1", "Carol", "alice_cc"),
      source: "chesscom" as const,
    };
    const list = store.create("owner", "view", "white", [onChessCom], {
      requestedPlayers: { lichess: "Alice", chesscom: "alice_cc" },
    });

    expect(openGame(list, 0)).toMatchObject({
      side: "black",
      flipped: true,
      requestedPlayers: { chesscom: "alice_cc" },
    });
  });

  it("returns null for a missing game", () => {
    const list = store.create("owner", "view", "white", []);
    expect(openGame(list, 3)).toBeNull();
  });

  it("returns null for a game whose PGN does not replay", () => {
    const list = store.create("owner", "view", "white", [
      { ...game("g1", "Alice", "Bob"), pgn: "1. e4 e4 *" },
    ]);
    expect(openGame(list, 0)).toBeNull();
  });
});
