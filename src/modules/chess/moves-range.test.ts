import { describe, expect, it } from "vitest";
import {
  formatPly,
  formatPlyRange,
  parseMoveTarget,
  parsePlyRange,
} from "./moves-range.js";

describe("parseMoveTarget", () => {
  it("parses initial position and full/half move numbers", () => {
    expect(parseMoveTarget("0", 30)).toBe(0);
    expect(parseMoveTarget("1", 30)).toBe(1);
    expect(parseMoveTarget("1w", 30)).toBe(1);
    expect(parseMoveTarget("1b", 30)).toBe(2);
    expect(parseMoveTarget("15", 30)).toBe(29);
    expect(parseMoveTarget("15W", 30)).toBe(29);
    expect(parseMoveTarget("15b", 30)).toBe(30);
  });

  it("ignores the dots written after a move number", () => {
    expect(parseMoveTarget("15.", 30)).toBe(29);
    expect(parseMoveTarget("15...", 30)).toBe(29);
    expect(parsePlyRange("11.-15.", 40)).toEqual({ from: 21, to: 30 });
    expect(parseMoveTarget(".", 30)).toBeNull();
  });

  it("rejects invalid syntax or out-of-range moves", () => {
    expect(parseMoveTarget("", 30)).toBeNull();
    expect(parseMoveTarget("abc", 30)).toBeNull();
    expect(parseMoveTarget("-1", 30)).toBeNull();
    expect(parseMoveTarget("16", 30)).toBeNull();
    expect(parseMoveTarget("15b", 29)).toBeNull();
  });
});

describe("parsePlyRange", () => {
  it("returns the whole game for empty input", () => {
    expect(parsePlyRange("", 40)).toEqual({ from: 1, to: 40 });
    expect(parsePlyRange("   ", 40)).toEqual({ from: 1, to: 40 });
    expect(parsePlyRange("", 0)).toBeNull();
  });

  it("parses full move ranges and half-move boundaries", () => {
    expect(parsePlyRange("11-15", 40)).toEqual({ from: 21, to: 30 });
    expect(parsePlyRange("11w-15w", 40)).toEqual({ from: 21, to: 29 });
    expect(parsePlyRange("11b-14w", 40)).toEqual({ from: 22, to: 27 });
    expect(parsePlyRange("11 - 15", 40)).toEqual({ from: 21, to: 30 });
    expect(parsePlyRange("11–15", 40)).toEqual({ from: 21, to: 30 });
    expect(parsePlyRange("11..15", 40)).toEqual({ from: 21, to: 30 });
  });

  it("handles open-ended and single-move selections", () => {
    expect(parsePlyRange("11-", 40)).toEqual({ from: 21, to: 40 });
    expect(parsePlyRange("-15", 40)).toEqual({ from: 1, to: 30 });
    expect(parsePlyRange("11", 40)).toEqual({ from: 21, to: 22 });
    expect(parsePlyRange("11w", 40)).toEqual({ from: 21, to: 21 });
    expect(parsePlyRange("11b", 40)).toEqual({ from: 22, to: 22 });
  });

  it("clamps un-suffixed end move when White played the last move", () => {
    expect(parsePlyRange("11-15", 29)).toEqual({ from: 21, to: 29 });
    expect(parsePlyRange("15", 29)).toEqual({ from: 29, to: 29 });
  });

  it("rejects inverted or out-of-range bounds", () => {
    expect(parsePlyRange("15-11", 40)).toBeNull();
    expect(parsePlyRange("11b-11w", 40)).toBeNull();
    expect(parsePlyRange("11-25", 40)).toBeNull();
    expect(parsePlyRange("15b-15b", 29)).toBeNull();
    expect(parsePlyRange("0-5", 40)).toBeNull();
    expect(parsePlyRange("foo-bar", 40)).toBeNull();
  });

  it("rejects a range with no bound, an unreadable bound or more than two", () => {
    expect(parsePlyRange("-", 40)).toBeNull();
    expect(parsePlyRange("foo-", 40)).toBeNull();
    expect(parsePlyRange("-bar", 40)).toBeNull();
    expect(parsePlyRange("foo", 40)).toBeNull();
    expect(parsePlyRange("1-2-3", 40)).toBeNull();
    expect(parsePlyRange("1w", 0)).toBeNull();
  });
});

describe("formatPly & formatPlyRange", () => {
  it("formats plies and ranges readably", () => {
    expect(formatPly(0)).toBe("0");
    expect(formatPly(21)).toBe("11w");
    expect(formatPly(22)).toBe("11b");

    expect(formatPlyRange(undefined, 40)).toBeNull();
    expect(formatPlyRange({ from: 1, to: 40 }, 40)).toBeNull();
    expect(formatPlyRange({ from: 21, to: 30 }, 40)).toBe("11–15");
    expect(formatPlyRange({ from: 22, to: 27 }, 40)).toBe("11b–14w");
    expect(formatPlyRange({ from: 21, to: 22 }, 40)).toBe("11");
  });

  it("respects a custom FEN starting on Black's turn and move > 1", () => {
    const start = { turn: "black" as const, fullmoves: 12 };
    expect(parseMoveTarget("12b", 3, start)).toBe(1);
    expect(parseMoveTarget("12w", 3, start)).toBeNull();
    expect(parseMoveTarget("13w", 3, start)).toBe(2);
    expect(parseMoveTarget("13b", 3, start)).toBe(3);

    expect(parsePlyRange("12b-13w", 3, start)).toEqual({ from: 1, to: 2 });
    expect(formatPly(1, start)).toBe("12b");
    expect(formatPly(2, start)).toBe("13w");
    expect(formatPlyRange({ from: 1, to: 2 }, 3, start)).toBe("12b–13w");
  });

  it("parses French b (Blancs) and n (Noirs) suffixes when locale is fr", () => {
    expect(parseMoveTarget("15b", 40, undefined, "fr")).toBe(29);
    expect(parseMoveTarget("15n", 40, undefined, "fr")).toBe(30);
    expect(parseMoveTarget("15w", 40, undefined, "fr")).toBe(29);
    expect(parsePlyRange("11b-15b", 40, undefined, "fr")).toEqual({
      from: 21,
      to: 29,
    });
    expect(parsePlyRange("11n-14b", 40, undefined, "fr")).toEqual({
      from: 22,
      to: 27,
    });
    expect(formatPly(21, undefined, "fr")).toBe("11b");
    expect(formatPly(22, undefined, "fr")).toBe("11n");
    expect(formatPlyRange({ from: 22, to: 27 }, 40, undefined, "fr")).toBe(
      "11n–14b"
    );
  });
});
