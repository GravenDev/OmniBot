import { beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";
import type { ChessSession } from "#modules/chess/types.js";

silenceLogs();

const mocks = vi.hoisted(() => ({
  ownedSession: vi.fn(),
  openGame: vi.fn(),
  analysesRun: vi.fn(async () => undefined),
  chessView: vi.fn(async () => ({ marker: "board" })),
  respondToButton: vi.fn(async () => undefined),
  replyEphemeral: vi.fn(async () => undefined),
}));

vi.mock(
  "#modules/chess/services/analyses.service.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("#modules/chess/services/analyses.service.js")
    >()),
    default: { run: mocks.analysesRun },
  })
);
vi.mock("#modules/chess/services/views.service.js", () => ({
  default: { chessView: mocks.chessView },
}));
vi.mock("./common.js", () => ({
  ownedSession: mocks.ownedSession,
  openGame: mocks.openGame,
}));
vi.mock("./response.js", () => ({
  respondToButton: mocks.respondToButton,
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));

import pick from "./pick.button.js";

const config = { t: ((key: string) => key) as never } as never;
const reply = vi.fn();
const interaction = { reply } as never;

function session(overrides: Partial<ChessSession> = {}): ChessSession {
  return {
    id: "session-id",
    ownerId: "owner",
    view: "board",
    side: "white",
    games: [{ pgn: "1. e4 *" } as never],
    page: 1,
    ply: 0,
    flipped: false,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

describe("chess game pick button", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.openGame.mockImplementation((list: ChessSession) => ({
      ...list,
      id: "board-id",
      parsed: { steps: [] },
    }));
  });

  it("refuses a game that cannot be parsed", async () => {
    const current = session();
    mocks.ownedSession.mockResolvedValue(current);
    mocks.openGame.mockReturnValue(null);

    await pick.execute(interaction, ["session-id", "0"], config);

    // A direct refusal is plain ephemeral text, like the other modules'.
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(interaction, "error.pgn");
    expect(reply).not.toHaveBeenCalled();
    expect(mocks.analysesRun).not.toHaveBeenCalled();
  });

  it("answers an invalid choice as such, not as a bad PGN", async () => {
    mocks.ownedSession.mockResolvedValue(session());

    await pick.execute(interaction, ["session-id", "nope"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.invalid"
    );
    expect(mocks.openGame).not.toHaveBeenCalled();
  });

  it("shows the picked game on its own board without analysing it", async () => {
    const current = session({
      games: [{ pgn: "1. e4 *" } as never, { pgn: "1. d4 *" } as never],
    });
    mocks.ownedSession.mockResolvedValue(current);

    await pick.execute(interaction, ["session-id", "1"], config);

    expect(mocks.openGame).toHaveBeenCalledWith(current, 1);
    expect(mocks.respondToButton).toHaveBeenCalledWith(interaction, {
      marker: "board",
    });
    expect(mocks.analysesRun).not.toHaveBeenCalled();
  });

  it("does nothing when the session expired", async () => {
    mocks.ownedSession.mockResolvedValue(null);

    await pick.execute(interaction, ["session-id", "0"], config);

    expect(mocks.openGame).not.toHaveBeenCalled();
  });
});
