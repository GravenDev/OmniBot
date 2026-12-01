import { beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";

silenceLogs();

const flow = {
  complete: vi.fn(async () => undefined),
  fail: vi.fn(async () => undefined),
};

const mocks = vi.hoisted(() => ({
  replyEphemeral: vi.fn(),
  analysesRun: vi.fn(async () => undefined),
  parseGame: vi.fn(() => ({ steps: [] })),
  gameSummary: vi.fn(() => ({ id: "pgn-game", pgn: "1. e4 *" })),
  openBoard: vi.fn(() => ({
    id: "session-id",
    view: "board",
    analysis: undefined,
  })),
  startDirectFlow: vi.fn(async () => ({
    complete: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
  })),
  preparingMessage: vi.fn(() => ({ marker: "preparing" })),
  analysingMessage: vi.fn(() => ({ marker: "analysing" })),
  chessView: vi.fn(async () => ({ marker: "board" })),
  errorMessage: vi.fn(() => ({ marker: "error" })),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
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
vi.mock("#modules/chess/commands/chess.command.js", () => ({
  PGN_FIELD_IDS: ["chess-pgn-0", "chess-pgn-1"],
  PGN_MODAL_ID: "chess-pgn",
}));
vi.mock("#modules/chess/games/summary.js", () => ({
  summaryOfGame: mocks.gameSummary,
}));
vi.mock("#modules/chess/games/pgn.js", () => ({ parseGame: mocks.parseGame }));
vi.mock("#modules/chess/views.js", () => ({
  analysingMessage: mocks.analysingMessage,
  errorMessage: mocks.errorMessage,
  preparingMessage: mocks.preparingMessage,
}));
vi.mock("#modules/chess/services/views.service.js", () => ({
  default: { chessView: mocks.chessView },
}));
vi.mock("./common.js", () => ({ openBoard: mocks.openBoard }));
vi.mock("./response.js", () => ({ startDirectFlow: mocks.startDirectFlow }));

import modal from "./pgn.modal.js";

const config = { t: ((key: string) => key) as never } as never;
const getTextInputValue = vi.fn(() => "1. e4 *");
const interaction = {
  fields: { getTextInputValue },
  user: { id: "owner" },
} as never;

describe("chess PGN modal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.gameSummary.mockReturnValue({ id: "pgn-game", pgn: "1. e4 *" });
    mocks.analysesRun.mockResolvedValue(undefined);
    mocks.startDirectFlow.mockResolvedValue(flow);
    mocks.parseGame.mockReturnValue({ steps: [] });
    mocks.openBoard.mockReturnValue({
      id: "session-id",
      view: "board",
      analysis: undefined,
    } as never);
  });

  it("rejects an unknown mode before reading the PGN", async () => {
    await modal.execute(interaction, ["unknown", "white"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.invalid"
    );
    expect(getTextInputValue).not.toHaveBeenCalled();
  });

  it("refuses a PGN that cannot be read", async () => {
    mocks.parseGame.mockReturnValue(null as never);

    await modal.execute(interaction, ["view", "white"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(interaction, "error.pgn");
    expect(mocks.startDirectFlow).not.toHaveBeenCalled();
  });

  it("shows a pasted game without analysing it", async () => {
    await modal.execute(interaction, ["view", "white"], config);

    expect(mocks.preparingMessage).toHaveBeenCalled();
    expect(mocks.analysesRun).not.toHaveBeenCalled();
    expect(flow.complete).toHaveBeenCalledWith({ marker: "board" });
  });

  it("analyses a game for the report and finishes the flow", async () => {
    await modal.execute(interaction, ["report", "black"], config);

    expect(mocks.analysingMessage).toHaveBeenCalled();
    expect(mocks.openBoard).toHaveBeenCalledWith(
      { ownerId: "owner", mode: "report", side: "black" },
      expect.objectContaining({ id: "pgn-game" }),
      { steps: [] }
    );
    expect(mocks.analysesRun).toHaveBeenCalled();
    expect(flow.complete).toHaveBeenCalledWith({ marker: "board" });
  });

  it("falls back to White for an unknown side", async () => {
    await modal.execute(interaction, ["analyse", "red"], config);

    expect(mocks.openBoard).toHaveBeenCalledWith(
      { ownerId: "owner", mode: "analyse", side: "white" },
      expect.anything(),
      expect.anything()
    );
  });

  it("fails the flow when analysis throws", async () => {
    mocks.analysesRun.mockRejectedValueOnce(new Error("boom"));

    await modal.execute(interaction, ["analyse", "white"], config);

    expect(flow.fail).toHaveBeenCalledWith({ marker: "error" });
    expect(flow.complete).not.toHaveBeenCalled();
  });

  it("fails the flow when the session cannot be created", async () => {
    mocks.openBoard.mockImplementationOnce(() => {
      throw new Error("boom");
    });

    await modal.execute(interaction, ["analyse", "white"], config);

    expect(flow.fail).toHaveBeenCalledWith({ marker: "error" });
  });
});
