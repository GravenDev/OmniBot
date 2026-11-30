import { describe, expect, it } from "vitest";
import { isLiveSource, SITE_NAMES } from "./sources.js";

describe("isLiveSource", () => {
  it("knows the chess sites, not the other sources", () => {
    expect(isLiveSource("lichess")).toBe(true);
    expect(isLiveSource("chesscom")).toBe(true);
    expect(isLiveSource("pgn")).toBe(false);
    expect(isLiveSource("url")).toBe(false);
    expect(isLiveSource("toString")).toBe(false);
  });

  it("names each site as members read it", () => {
    expect(SITE_NAMES).toEqual({ lichess: "Lichess", chesscom: "Chess.com" });
  });
});
