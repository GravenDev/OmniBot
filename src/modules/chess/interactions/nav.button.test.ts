import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChessSession } from "#modules/chess/types.js";

const mocks = vi.hoisted(() => ({
  ownedSession: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  chessView: vi.fn(async (session: ChessSession) => ({
    components: [],
    marker: session.view,
    ply: session.ply,
    flipped: session.flipped,
  })),
  errorMessage: vi.fn(() => ({ marker: "error" })),
  replyEphemeral: vi.fn(),
  editButtonMessage: vi.fn(),
  queuedButtonEdit: vi.fn(),
  exclusive: vi.fn(async (_id: string, task: () => Promise<unknown>) => task()),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/session.service.js", () => ({
  default: { get: mocks.get, update: mocks.update },
}));
vi.mock("#modules/chess/views.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#modules/chess/views.js")>()),
  errorMessage: mocks.errorMessage,
}));
vi.mock("#modules/chess/services/autoplay.service.js", () => ({
  default: { exclusive: mocks.exclusive },
}));
vi.mock("#modules/chess/services/views.service.js", () => ({
  default: { chessView: mocks.chessView },
}));
vi.mock("./common.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./common.js")>()),
  ownedSession: mocks.ownedSession,
}));
vi.mock("./response.js", () => ({
  beginButtonEdit: vi.fn(
    async (i: unknown) => async (msg: unknown) =>
      mocks.editButtonMessage(i, msg)
  ),
  queuedButtonEdit: mocks.queuedButtonEdit,
}));

import nav from "./nav.button.js";

const config = { t: ((key: string) => key) as never } as never;
const reply = vi.fn();
const interaction = { reply } as never;

function session(overrides: Partial<ChessSession> = {}): ChessSession {
  return {
    id: "session-id",
    ownerId: "owner",
    mode: "view",
    view: "board",
    side: "white",
    games: [],
    parsed: {
      headers: new Map(),
      steps: Array.from({ length: 6 }, () => ({})),
      positions: [],
    } as never,
    page: 1,
    ply: 3,
    flipped: false,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

describe("chess navigation button", () => {
  let current: ChessSession;

  beforeEach(() => {
    vi.clearAllMocks();
    current = session();
    mocks.ownedSession.mockResolvedValue(current);
    mocks.update.mockImplementation(
      (_id: string, patch: Partial<ChessSession>) =>
        Object.assign(current, patch)
    );
    mocks.get.mockImplementation(() => current);
    // Draws one press at a time, as the board's queue does, through the
    // board's own message.
    let queue: Promise<unknown> = Promise.resolve();
    mocks.queuedButtonEdit.mockImplementation(
      (pressed: unknown, _id: string, render: () => Promise<unknown>) => {
        const drawn = queue.then(async () => {
          const message = await render();
          if (message) await mocks.editButtonMessage(pressed, message);
          return message;
        });
        queue = drawn.catch(() => undefined);
        return drawn;
      }
    );
  });

  it("moves two plies on for two quick presses", async () => {
    await Promise.all([
      nav.execute(interaction, ["session-id", "next"], config),
      nav.execute(interaction, ["session-id", "next"], config),
    ]);

    expect(current.ply).toBe(5);
  });

  it("flips back for two quick presses", async () => {
    await Promise.all([
      nav.execute(interaction, ["session-id", "flip"], config),
      nav.execute(interaction, ["session-id", "flip"], config),
    ]);

    expect(current.flipped).toBe(false);
  });

  it("answers that the session expired when it is gone by its turn", async () => {
    mocks.get.mockReturnValue(null);

    await nav.execute(interaction, ["session-id", "next"], config);

    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.editButtonMessage).not.toHaveBeenCalled();
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.expired"
    );
  });

  it("redraws through the board's edit queue", async () => {
    await nav.execute(interaction, ["session-id", "next"], config);

    expect(mocks.queuedButtonEdit).toHaveBeenCalledWith(
      interaction,
      "session-id",
      expect.any(Function)
    );
  });

  it.each([
    ["first", { ply: 0 }],
    ["last", { ply: 6 }],
    ["prev", { ply: 2 }],
    ["next", { ply: 4 }],
    ["flip", { flipped: true }],
  ] as const)("applies the %s action", async (action, patch) => {
    await nav.execute(interaction, ["session-id", action], config);

    expect(mocks.update).toHaveBeenCalledWith("session-id", patch);
    expect(mocks.editButtonMessage).toHaveBeenCalledWith(
      interaction,
      expect.objectContaining(patch)
    );
  });

  it("clamps prev and next to the game bounds", async () => {
    current = session({ ply: 0 });
    mocks.ownedSession.mockResolvedValue(current);
    await nav.execute(interaction, ["session-id", "prev"], config);
    expect(mocks.update).toHaveBeenLastCalledWith("session-id", { ply: 0 });

    current = session({ ply: 6 });
    mocks.ownedSession.mockResolvedValue(current);
    await nav.execute(interaction, ["session-id", "next"], config);
    expect(mocks.update).toHaveBeenLastCalledWith("session-id", { ply: 6 });
  });

  it("rejects an unknown action", async () => {
    await nav.execute(interaction, ["session-id", "unknown"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.invalid"
    );
    expect(mocks.update).not.toHaveBeenCalled();
    // An error alone leaves the board, and its autoplay, as they were.
    expect(mocks.queuedButtonEdit).not.toHaveBeenCalled();
  });

  it("asks for a PGN before navigating an unparsed session", async () => {
    current = session({ parsed: undefined });
    mocks.ownedSession.mockResolvedValue(current);

    await nav.execute(interaction, ["session-id", "next"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(interaction, "error.pgn");
    expect(reply).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("does nothing when the session expired", async () => {
    mocks.ownedSession.mockResolvedValue(null);

    await nav.execute(interaction, ["session-id", "next"], config);

    expect(reply).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("flips an animated board while locking concurrent animated flips and handling errors", async () => {
    current = session({ animated: true, flipped: false, revision: 0 });
    mocks.ownedSession.mockResolvedValue(current);
    const deferUpdate = vi.fn(async () => undefined);
    const animatedInteraction = { reply, deferUpdate } as never;

    await nav.execute(animatedInteraction, ["session-id", "flip"], config);
    expect(current.flipped).toBe(true);
    expect(mocks.editButtonMessage).toHaveBeenCalledTimes(1);
    // Posted in the board's queue, after the edits pressed meanwhile.
    expect(mocks.exclusive).toHaveBeenCalledWith(
      "session-id",
      expect.any(Function)
    );

    mocks.chessView.mockRejectedValueOnce(new Error("webp failed"));
    await nav.execute(animatedInteraction, ["session-id", "flip"], config);
    // The flip asked for still happens, on a still board.
    expect(current.flipped).toBe(false);
    // The member is told, on the board drawn still again.
    expect(current.animated).toBe(false);
    expect(
      JSON.stringify(mocks.editButtonMessage.mock.calls.at(-1)?.[1])
    ).toContain("error.animation");
  });
});
