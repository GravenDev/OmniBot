import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseGame } from "#modules/chess/games/pgn.js";
import type { ChessSession } from "#modules/chess/types.js";

const mocks = vi.hoisted(() => ({
  replyEphemeral: vi.fn(),
  ownedSession: vi.fn(),
  update: vi.fn(),
  chessView: vi.fn(async (s: ChessSession) => ({
    marker: "board",
    ply: s.ply,
  })),
  exclusive: vi.fn(async (_id: string, task: () => Promise<unknown>) => task()),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/session.service.js", () => ({
  default: { update: mocks.update },
}));
vi.mock("#modules/chess/services/views.service.js", () => ({
  default: { chessView: mocks.chessView },
}));
vi.mock("#modules/chess/services/autoplay.service.js", () => ({
  default: { exclusive: mocks.exclusive },
}));
vi.mock("./common.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./common.js")>()),
  ownedSession: mocks.ownedSession,
}));

import jumpModal from "./jump.modal.js";

const config = { t: (k: string) => k } as never;
const parsed = parseGame("1. e4 e5 2. Nf3 Nc6 *")!;

function makeSession(): ChessSession {
  return {
    id: "s1",
    ownerId: "u1",
    mode: "view",
    view: "board",
    side: "white",
    games: [],
    page: 1,
    parsed,
    ply: 0,
    flipped: false,
    revision: 0,
    expiresAt: Date.now() + 60_000,
  };
}

function makeInteraction(value: string, fromMessage = true) {
  return {
    isModalSubmit: () => true,
    isFromMessage: () => fromMessage,
    fields: { getTextInputValue: () => value },
    deferUpdate: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
  };
}

describe("chess jump modal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockImplementation((_id, patch) =>
      Object.assign(currentSession, patch)
    );
  });

  let currentSession = makeSession();

  it("jumps to the requested move and edits the board", async () => {
    currentSession = makeSession();
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    const interaction = makeInteraction("2w");

    await jumpModal.execute(interaction as never, ["s1"], config);

    expect(interaction.deferUpdate).toHaveBeenCalledTimes(1);
    expect(currentSession.ply).toBe(3);
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
  });

  it("acknowledges the modal before waiting for the board's edit queue", async () => {
    currentSession = makeSession();
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    const interaction = makeInteraction("2w");
    let acknowledgedFirst = false;
    mocks.exclusive.mockImplementationOnce(async (_id, task) => {
      acknowledgedFirst = interaction.deferUpdate.mock.calls.length === 1;
      return task();
    });

    await jumpModal.execute(interaction as never, ["s1"], config);

    expect(acknowledgedFirst).toBe(true);
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
  });

  it("rejects out-of-range moves ephemerally", async () => {
    currentSession = makeSession();
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    const interaction = makeInteraction("99");

    await jumpModal.execute(interaction as never, ["s1"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "viewer.jumpInvalid"
    );
    expect(interaction.editReply).not.toHaveBeenCalled();
  });

  it("drops the edit when a newer navigation changed the revision mid-render", async () => {
    currentSession = makeSession();
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    mocks.chessView.mockImplementationOnce(async (s) => {
      currentSession.revision = 99;
      return { marker: "board", ply: s.ply };
    });
    const interaction = makeInteraction("1b", false);

    await jumpModal.execute(interaction as never, ["s1"], config);

    expect(interaction.deferReply).toHaveBeenCalledTimes(1);
    expect(interaction.editReply).not.toHaveBeenCalled();
  });
});
