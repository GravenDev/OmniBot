import { describe, expect, it, vi } from "vitest";
import type { ChessSession } from "#modules/chess/types.js";

const mocks = vi.hoisted(() => ({
  chessView: vi.fn(async () => ({ marker: "view" })),
  table: vi.fn(() => ({ best: ":best:" })),
}));
vi.mock("#modules/chess/views.js", () => ({ chessView: mocks.chessView }));
vi.mock("./rating-emojis.service.js", () => ({
  default: { table: mocks.table },
}));

const { default: views } = await import("./views.service.js");

describe("chessView", () => {
  it("draws the session with the rating emojis loaded", async () => {
    const session = { id: "s1" } as ChessSession;
    const t = (key: string) => key;

    expect(await views.chessView(session, t as never, false)).toEqual({
      marker: "view",
    });
    expect(mocks.chessView).toHaveBeenCalledWith(
      session,
      t,
      { best: ":best:" },
      false,
      {}
    );
  });
});
