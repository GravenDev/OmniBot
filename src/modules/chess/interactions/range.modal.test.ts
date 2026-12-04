import { beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import type { ChessSession } from "#modules/chess/types.js";

silenceLogs();

const mocks = vi.hoisted(() => ({
  replyEphemeral: vi.fn(),
  ownedSession: vi.fn(),
  update: vi.fn(),
  chessView: vi.fn(async (s: ChessSession) => ({
    components: [],
    marker: s.animated ? "animated" : "static",
    range: s.range,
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

import animations from "#modules/chess/services/animations.service.js";
import rangeModal from "./range.modal.js";

const config = { t: (k: string) => k } as never;
const parsed = parseGame("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *")!;

function makeSession(overrides: Partial<ChessSession> = {}): ChessSession {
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
    animated: true,
    revision: 0,
    expiresAt: Date.now() + 60_000,
    ...overrides,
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

describe("chess range modal", () => {
  let currentSession = makeSession();

  beforeEach(() => {
    vi.clearAllMocks();
    animations.finish("s1");
    mocks.update.mockImplementation((_id, patch) =>
      Object.assign(currentSession, patch)
    );
  });

  it("renders the requested range and updates the session", async () => {
    currentSession = makeSession({ view: "report" });
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    const interaction = makeInteraction("1-2");

    await rangeModal.execute(interaction as never, ["s1"], config);

    expect(interaction.deferUpdate).toHaveBeenCalledTimes(1);
    expect(currentSession.view).toBe("board");
    expect(currentSession.range).toEqual({ from: 1, to: 4 });
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
  });

  it("keeps the guild's language for the range the subtitle shows", async () => {
    currentSession = makeSession();
    mocks.ownedSession.mockResolvedValueOnce(currentSession);

    await rangeModal.execute(makeInteraction("1n-2b") as never, ["s1"], {
      t: (k: string) => k,
      locale: "fr",
    } as never);

    expect(currentSession.range).toEqual({ from: 2, to: 3 });
    expect(currentSession.locale).toBe("fr");
  });

  it("rejects invalid ranges and defers when already animating", async () => {
    currentSession = makeSession();
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    const bad = makeInteraction("99-100");
    await rangeModal.execute(bad as never, ["s1"], config);
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      bad,
      "viewer.rangeInvalid"
    );

    animations.start("s1");
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    const busy = makeInteraction("1-2");
    await rangeModal.execute(busy as never, ["s1"], config);
    expect(busy.deferUpdate).toHaveBeenCalledTimes(1);
    expect(busy.editReply).not.toHaveBeenCalled();
  });

  it("shows the range when an autoplay move lands while the modal is acknowledged", async () => {
    currentSession = makeSession({ animated: false });
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    const interaction = makeInteraction("1-2");
    interaction.deferUpdate.mockImplementationOnce(async () => {
      currentSession.ply = 1;
      currentSession.revision = (currentSession.revision ?? 0) + 1;
    });

    await rangeModal.execute(interaction as never, ["s1"], config);

    expect(mocks.exclusive).toHaveBeenCalledTimes(2);
    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ marker: "animated" })
    );
  });

  it("opens the board asked for from the report even when its animation fails", async () => {
    currentSession = makeSession({ view: "report", animated: false });
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    mocks.chessView.mockRejectedValueOnce(new Error("Animation queue is full"));

    await rangeModal.execute(makeInteraction("1-2") as never, ["s1"], config);

    expect(currentSession.view).toBe("board");
    expect(currentSession.animated).toBe(false);
    // The range that failed is not kept for the next 🎬.
    expect(currentSession.range).toBeUndefined();
  });

  it("tells the member, on the board itself, that the animation failed", async () => {
    currentSession = makeSession({ animated: false });
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    mocks.chessView.mockRejectedValueOnce(new Error("Animation queue is full"));
    const interaction = makeInteraction("1-2");

    await rangeModal.execute(interaction as never, ["s1"], config);

    expect(interaction.deferUpdate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(interaction.editReply.mock.calls[0]?.[0])).toContain(
      "error.animation"
    );
    expect(currentSession.animated).toBe(false);
  });

  it("falls back to static board on render error when not from a message", async () => {
    currentSession = makeSession();
    mocks.ownedSession.mockResolvedValueOnce(currentSession);
    mocks.chessView
      .mockRejectedValueOnce(new Error("webp failed"))
      .mockResolvedValueOnce({
        components: [],
        marker: "static",
        range: undefined,
      });
    const interaction = makeInteraction("1-2", false);

    await rangeModal.execute(interaction as never, ["s1"], config);

    expect(interaction.deferReply).toHaveBeenCalledTimes(1);
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
    expect(animations.isMaking("s1")).toBe(false);
  });
});
