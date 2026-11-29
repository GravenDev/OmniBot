import { describe, expect, it } from "vitest";
import { backoff, pollInterval } from "./polling.js";

describe("live polling", () => {
  it("checks fast games more often than long ones", () => {
    expect(pollInterval("60+0")).toBe(5_000);
    expect(pollInterval("180+2")).toBe(5_000);
    expect(pollInterval("600+5")).toBe(10_000);
    expect(pollInterval("1800+0")).toBe(10_000);
    expect(pollInterval("3600+0")).toBe(30_000);
    expect(pollInterval("1/259200")).toBe(30_000);
  });

  it("reads Chess.com, whose live feed is its web client's, at most every 15 s", () => {
    expect(pollInterval("60+0", "chesscom")).toBe(15_000);
    expect(pollInterval("600+5", "chesscom")).toBe(15_000);
    expect(pollInterval("1/259200", "chesscom")).toBe(30_000);
    expect(pollInterval("60+0", "lichess")).toBe(5_000);
  });

  it("doubles the wait at each failure, up to its steps and its cap", () => {
    const limits = { capMs: 60_000, steps: 2 };
    expect(backoff(5_000, 1, limits)).toBe(5_000);
    expect(backoff(5_000, 2, limits)).toBe(10_000);
    expect(backoff(5_000, 3, limits)).toBe(20_000);
    expect(backoff(5_000, 9, limits)).toBe(20_000);
    expect(backoff(50_000, 2, limits)).toBe(60_000);
  });
});
