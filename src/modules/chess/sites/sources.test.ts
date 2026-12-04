import { describe, expect, it } from "vitest";
import { isChessSite, SITE_NAMES } from "./sources.js";

describe("isChessSite", () => {
  it("knows the chess sites, not the other sources", () => {
    expect(isChessSite("lichess")).toBe(true);
    expect(isChessSite("chesscom")).toBe(true);
    expect(isChessSite("pgn")).toBe(false);
    expect(isChessSite("url")).toBe(false);
    expect(isChessSite("toString")).toBe(false);
  });

  it("names each site as members read it", () => {
    expect(SITE_NAMES).toEqual({ lichess: "Lichess", chesscom: "Chess.com" });
  });
});
