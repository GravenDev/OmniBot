import { beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";

silenceLogs();

const mocks = vi.hoisted(() => ({
  replyEphemeral: vi.fn(),
  fetchGameFromUrl: vi.fn(),
  openBoard: vi.fn(),
  update: vi.fn(),
  chessView: vi.fn(async () => ({ marker: "board" })),
  complete: vi.fn(async () => undefined),
  fail: vi.fn(async () => undefined),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/sites.service.js", () => ({
  default: { fetchGameFromUrl: mocks.fetchGameFromUrl },
}));
vi.mock("#modules/chess/services/session.service.js", () => ({
  default: { update: mocks.update },
}));
vi.mock("#modules/chess/services/views.service.js", () => ({
  default: { chessView: mocks.chessView },
}));
vi.mock("./common.js", () => ({ openBoard: mocks.openBoard }));
vi.mock("./response.js", () => ({
  deferWithEphemeralStatus: vi.fn(async () => ({
    complete: mocks.complete,
    fail: mocks.fail,
  })),
}));

import openButton from "./open.button.js";

const config = { t: (k: string) => k } as never;
const interaction = {
  isButton: () => true,
  user: { id: "u1" },
} as never;

describe("chess live open button", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects malformed customId parts", async () => {
    await openButton.execute(
      interaction,
      ["unknown", "live", "id1", "0"],
      config
    );
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.invalid"
    );
  });

  it("opens a finished game and respects the flipped flag", async () => {
    mocks.fetchGameFromUrl.mockResolvedValueOnce({ pgn: "1. e4 e5 *" });
    mocks.openBoard.mockReturnValueOnce({ id: "s1" });

    await openButton.execute(
      interaction,
      ["chesscom", "daily", "12345", "1"],
      config
    );

    expect(mocks.fetchGameFromUrl).toHaveBeenCalledWith(
      "https://www.chess.com/game/daily/12345"
    );
    expect(mocks.openBoard).toHaveBeenCalledWith(
      { ownerId: "u1", mode: "view", side: "black" },
      expect.anything(),
      expect.anything()
    );
    expect(mocks.update).toHaveBeenCalledWith("s1", { flipped: true });
    expect(mocks.complete).toHaveBeenCalledWith({ marker: "board" });
  });

  it("reports fetch and PGN failures cleanly", async () => {
    mocks.fetchGameFromUrl.mockResolvedValueOnce({ pgn: "" });
    await openButton.execute(
      interaction,
      ["lichess", "live", "abc12345", "0"],
      config
    );
    expect(mocks.fail).toHaveBeenCalledTimes(1);

    mocks.fetchGameFromUrl.mockRejectedValueOnce(new Error("down"));
    await openButton.execute(
      interaction,
      ["lichess", "live", "abc12345", "0"],
      config
    );
    expect(mocks.fail).toHaveBeenCalledTimes(2);
  });
});
