import { describe, expect, it } from "vitest";
import { gameSummaryFromPgn } from "./summary.js";

function samplePgn(site = "https://lichess.org/abcd1234"): string {
  return [
    '[Event "Rated game"]',
    `[Site "${site}"]`,
    '[White "Alice"]',
    '[Black "Bob"]',
    '[Result "1-0"]',
    '[UTCDate "2026.11.25"]',
    '[UTCTime "10:00:00"]',
    '[TimeControl "180+2"]',
    "",
    "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 1-0",
    "",
  ].join("\n");
}

describe("gameSummaryFromPgn", () => {
  it("reads the headers, the result, the clock and the Site link", () => {
    const summary = gameSummaryFromPgn(samplePgn(), "lichess", "");

    expect(summary).toMatchObject({
      id: "abcd1234",
      source: "lichess",
      white: "Alice",
      black: "Bob",
      result: "white",
      timeControl: "180+2",
      speed: "blitz",
      url: "https://lichess.org/abcd1234",
    });
    expect(summary?.playedAt?.toISOString()).toBe("2026-11-25T10:00:00.000Z");
    expect(summary?.pgn).toContain("1. e4 e5");
  });

  it("honours an explicit id, url and API speed, and ignores non-chess sites", () => {
    const summary = gameSummaryFromPgn(
      samplePgn(),
      "pgn",
      "local-id",
      "https://example.com/watch",
      "bullet"
    );
    expect(summary).toMatchObject({
      id: "local-id",
      source: "pgn",
      speed: "bullet",
      url: "https://example.com/watch",
    });

    const elsewhere = gameSummaryFromPgn(
      samplePgn("https://example.com/abcd1234"),
      "lichess",
      ""
    );
    expect(elsewhere?.url).toBeNull();
  });

  it("returns null when there is no game to parse", () => {
    expect(gameSummaryFromPgn("not a pgn", "pgn", "id")).toBeNull();
    expect(
      gameSummaryFromPgn('[White "Alice"]\n[Black "Bob"]\n\n*', "pgn", "id")
    ).toMatchObject({ white: "Alice", black: "Bob", result: "unknown" });
  });
});
