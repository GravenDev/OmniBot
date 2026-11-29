import { Chess } from "chessops";
import { describe, expect, it } from "vitest";
import {
  BADGE,
  boardSquare,
  COORD,
  piecesOf,
  ratingBadgePosition,
  SQUARE,
} from "./board.js";

describe("board rendering geometry", () => {
  it("keeps a1 at the bottom left and h8 at the top right", () => {
    expect(boardSquare(0, false).x).toBeCloseTo(COORD, 6);
    expect(boardSquare(0, false).y).toBeCloseTo(COORD + 7 * SQUARE, 6);
    expect(boardSquare(63, false).x).toBeCloseTo(COORD + 7 * SQUARE, 6);
    expect(boardSquare(63, false).y).toBeCloseTo(COORD, 6);
  });

  it("flips the squares without moving the pieces' own coordinates", () => {
    expect(boardSquare(0, true).x).toBeCloseTo(COORD + 7 * SQUARE, 6);
    expect(boardSquare(0, true).y).toBeCloseTo(COORD, 6);
    expect(boardSquare(63, true).x).toBeCloseTo(COORD, 6);
    expect(boardSquare(63, true).y).toBeCloseTo(COORD + 7 * SQUARE, 6);
  });

  it("offsets the badge a quarter of its size inside the top-right corner", () => {
    const inset = Math.round(BADGE * 0.25);
    const square = boardSquare(12);
    const badge = ratingBadgePosition(12);
    expect(badge.x).toBeCloseTo(square.x + SQUARE - BADGE + inset, 6);
    expect(badge.y).toBeCloseTo(square.y - inset, 6);
  });

  it("names every piece of a position after its asset, on its square", () => {
    const pieces = piecesOf(Chess.default());
    expect(pieces).toHaveLength(32);
    expect(pieces.find((piece) => piece.square === 0)).toMatchObject({
      key: "wR",
    });
    expect(pieces.find((piece) => piece.square === 12)).toMatchObject({
      key: "wP",
    });
    expect(pieces.find((piece) => piece.square === 60)).toMatchObject({
      key: "bK",
    });
  });
});
