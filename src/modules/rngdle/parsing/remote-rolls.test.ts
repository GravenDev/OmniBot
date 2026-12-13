import { describe, expect, it } from "vitest";
import { parseRollsPage, RngdleApiError } from "./remote-rolls.js";

const ROLL = {
  id: "r1",
  number: 111883,
  totalScore: 41731,
  badgeCount: 1,
  rolledAt: "2026-12-13T10:00:00.000Z",
};

describe("parseRollsPage", () => {
  it("reads a page of rolls", () => {
    expect(parseRollsPage({ rolls: [ROLL], hasMore: true })).toEqual({
      rolls: [
        {
          id: "r1",
          number: 111883,
          score: 41731,
          badgeCount: 1,
          rolledAt: new Date("2026-12-13T10:00:00.000Z"),
        },
      ],
      hasMore: true,
    });
  });

  it("refuses an array, as the answer or as a roll", () => {
    expect(() => parseRollsPage([])).toThrow(RngdleApiError);
    expect(() => parseRollsPage({ rolls: [[]] })).toThrow(RngdleApiError);
  });
});
