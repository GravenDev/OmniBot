import { beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";
import type { ChessSession } from "#modules/chess/types.js";

silenceLogs();

const mocks = vi.hoisted(() => {
  const edit = vi.fn(async () => undefined);
  return {
    get: vi.fn(),
    update: vi.fn(),
    ownedSession: vi.fn(),
    queuedButtonEdit: vi.fn(),
    beginButtonEdit: vi.fn(async () => edit),
    edit,
    chessView: vi.fn(async (session: ChessSession) => ({
      marker: session.view,
    })),
    errorMessage: vi.fn(() => ({ marker: "error" })),
    withNotice: vi.fn((message: object, content: string) => ({
      ...message,
      notice: content,
    })),
    replyEphemeral: vi.fn(),
    analysesRun: vi.fn(async () => undefined),
    exclusive: vi.fn(),
    queued: false,
  };
});

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/session.service.js", () => ({
  default: { get: mocks.get, update: mocks.update },
}));
vi.mock("#modules/chess/views.js", () => ({
  errorMessage: mocks.errorMessage,
  withNotice: mocks.withNotice,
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
vi.mock("./response.js", () => ({
  beginButtonEdit: mocks.beginButtonEdit,
  queuedButtonEdit: mocks.queuedButtonEdit,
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

import action from "./action.button.js";

const t = ((key: string) => key) as never;
const config = { t } as never;

function session(overrides: Partial<ChessSession> = {}): ChessSession {
  return {
    id: "session-id",
    ownerId: "owner",
    mode: "report",
    view: "report",
    side: "white",
    games: [],
    parsed: { headers: new Map(), steps: [], positions: [] } as never,
    page: 1,
    ply: 0,
    flipped: false,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

const analysis = {
  accuracies: { white: 90, black: 80 },
  ratings: [],
  evaluations: [],
  counts: { white: [], black: [] },
};

describe("chess action buttons", () => {
  let current: ChessSession;

  beforeEach(() => {
    vi.clearAllMocks();
    current = session();
    mocks.update.mockImplementation(
      (_id: string, patch: Partial<ChessSession>) =>
        Object.assign(current, patch)
    );
    mocks.get.mockImplementation(() => current);
    // One task at a time, as the board's queue runs them.
    let queue: Promise<unknown> = Promise.resolve();
    mocks.exclusive.mockImplementation(
      (_id: string, task: () => Promise<unknown>) => {
        const done = queue.then(async () => {
          mocks.queued = true;
          try {
            return await task();
          } finally {
            mocks.queued = false;
          }
        });
        queue = done.catch(() => undefined);
        return done;
      }
    );
    // Acknowledges, then draws in the queue, like the real one.
    mocks.queuedButtonEdit.mockImplementation(
      async (pressed: unknown, id: string, render: () => Promise<unknown>) => {
        const edit = await mocks.beginButtonEdit(pressed);
        return mocks.exclusive(id, async () => {
          const message = await render();
          if (!message) return null;
          await edit(message);
          return edit;
        });
      }
    );
  });

  it("switches tabs in the board's edit queue, stopping its autoplay", async () => {
    current = session({ analysis, view: "board" });
    mocks.ownedSession.mockResolvedValue(current);
    await action.execute({} as never, ["session-id", "analyse"], config);

    expect(mocks.queuedButtonEdit).toHaveBeenCalledWith(
      {},
      "session-id",
      expect.any(Function)
    );
    expect(mocks.edit).toHaveBeenCalledTimes(1);
  });

  it("shows the analysing notice in the board's edit queue", async () => {
    current = session({ view: "board" });
    mocks.ownedSession.mockResolvedValue(current);
    const queued: boolean[] = [];
    mocks.edit.mockImplementation(async () => {
      queued.push(mocks.queued);
    });

    await action.execute({} as never, ["session-id", "analyse"], config);

    expect(queued[0]).toBe(true);
  });

  it("opens the finished analysis in the board's edit queue, stopping an autoplay started meanwhile", async () => {
    current = session({ view: "board" });
    mocks.ownedSession.mockResolvedValue(current);
    const queued: boolean[] = [];
    mocks.edit.mockImplementation(async () => {
      queued.push(mocks.queued);
    });

    await action.execute({} as never, ["session-id", "report"], config);

    expect(queued).toEqual([true, true]);
    expect(mocks.exclusive).toHaveBeenCalledTimes(2);
  });

  it("shows a failed analysis in the board's edit queue", async () => {
    current = session({ view: "board" });
    mocks.ownedSession.mockResolvedValue(current);
    mocks.analysesRun.mockRejectedValueOnce(new Error("boom"));
    const queued: boolean[] = [];
    mocks.edit.mockImplementation(async () => {
      queued.push(mocks.queued);
    });

    await action.execute({} as never, ["session-id", "analyse"], config);

    expect(queued).toEqual([true, true]);
  });

  it("alternates sides for two quick presses on the opponent's tab", async () => {
    current = session({ analysis, view: "report" });
    mocks.ownedSession.mockResolvedValue(current);

    await Promise.all([
      action.execute({} as never, ["session-id", "opponent"], config),
      action.execute({} as never, ["session-id", "opponent"], config),
    ]);

    expect(current.side).toBe("white");
  });

  it("posts the result apart when its edit fails, leaving the queue to give ▶ back", async () => {
    current = session({ view: "board" });
    mocks.ownedSession.mockResolvedValue(current);
    mocks.edit
      .mockImplementationOnce(async () => undefined)
      .mockImplementationOnce(async () => {
        throw new Error("Unknown Webhook");
      });
    const followUp = vi.fn(async () => undefined);

    await action.execute(
      { followUp } as never,
      ["session-id", "report"],
      config
    );

    expect(followUp).toHaveBeenCalledTimes(1);
    expect(followUp).toHaveBeenCalledWith({ marker: "report" });
    // The queue sees the failed redraw, and settles the autoplay it stopped.
    await expect(mocks.exclusive.mock.results[1]!.value).rejects.toThrow(
      "Unknown Webhook"
    );
  });

  it("flips the report's side and edits the same message", async () => {
    current = session({ analysis, view: "report" });
    mocks.ownedSession.mockResolvedValue(current);

    await action.execute({} as never, ["session-id", "opponent"], config);

    expect(mocks.update).toHaveBeenCalledWith("session-id", {
      side: "black",
      view: "report",
      animated: false,
    });
    expect(mocks.chessView).toHaveBeenCalledWith(current, t);
    expect(mocks.edit).toHaveBeenCalledWith({ marker: "report" });
  });

  it("switches to the analyse tab by editing the same message", async () => {
    current = session({ analysis, view: "board" });
    mocks.ownedSession.mockResolvedValue(current);

    await action.execute({} as never, ["session-id", "analyse"], config);

    expect(mocks.update).toHaveBeenCalledWith("session-id", {
      view: "analyse",
      animated: false,
    });
    expect(mocks.edit).toHaveBeenCalledWith({ marker: "analyse" });
  });

  it("switches back to the game tab", async () => {
    current = session({ analysis, view: "analyse" });
    mocks.ownedSession.mockResolvedValue(current);

    await action.execute({} as never, ["session-id", "board"], config);

    expect(mocks.update).toHaveBeenCalledWith("session-id", {
      view: "board",
      animated: false,
    });
    expect(mocks.edit).toHaveBeenCalledWith({ marker: "board" });
  });

  it("runs the analysis itself when the report is clicked first", async () => {
    current = session({ mode: "report", view: "board" });
    mocks.ownedSession.mockResolvedValue(current);

    await action.execute({} as never, ["session-id", "report"], config);

    expect(mocks.analysesRun).toHaveBeenCalledWith(current);
    expect(mocks.beginButtonEdit).toHaveBeenCalledWith({});
    expect(mocks.replyEphemeral).not.toHaveBeenCalled();
    expect(mocks.edit.mock.calls.map(([message]) => message)).toEqual([
      { marker: "board", notice: "viewer.analysing" },
      { marker: "report" },
    ]);
  });

  it("shows the game with a notice before opening the analyse tab", async () => {
    current = session({ view: "board" });
    mocks.ownedSession.mockResolvedValue(current);

    await action.execute({} as never, ["session-id", "analyse"], config);

    expect(mocks.beginButtonEdit).toHaveBeenCalledWith({});
    expect(mocks.withNotice).toHaveBeenCalledWith(
      { marker: "board" },
      "viewer.analysing"
    );
    expect(mocks.analysesRun).toHaveBeenCalledWith(current);
    expect(mocks.edit.mock.calls.map(([message]) => message)).toEqual([
      { marker: "board", notice: "viewer.analysing" },
      { marker: "analyse" },
    ]);
  });

  it("edits the same message with an error when analysis fails", async () => {
    current = session({ view: "board" });
    mocks.ownedSession.mockResolvedValue(current);
    mocks.analysesRun.mockRejectedValueOnce(new Error("boom"));

    await action.execute({} as never, ["session-id", "analyse"], config);

    expect(mocks.withNotice).toHaveBeenLastCalledWith(
      { marker: "board" },
      "error.analysis"
    );
    expect(mocks.edit).toHaveBeenLastCalledWith({
      marker: "board",
      notice: "error.analysis",
    });
  });

  it("refuses an unparsed session with plain ephemeral text", async () => {
    mocks.ownedSession.mockResolvedValue(session({ parsed: undefined }));

    await action.execute({} as never, ["session-id", "board"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith({}, "error.pgn");
    expect(mocks.edit).not.toHaveBeenCalled();
    expect(mocks.exclusive).not.toHaveBeenCalled();
  });

  it("refuses the switch before an analysis exists", async () => {
    current = session({ mode: "view", view: "board" });
    mocks.ownedSession.mockResolvedValue(current);

    await action.execute({} as never, ["session-id", "opponent"], config);

    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.chessView).not.toHaveBeenCalled();
    expect(mocks.replyEphemeral).toHaveBeenCalledWith({}, "error.invalid");
  });

  it("opens jump and range modals with current values", async () => {
    current = session({ ply: 3, range: { from: 1, to: 4 } });
    mocks.ownedSession.mockResolvedValue(current);
    const showModal = vi.fn(async () => undefined);

    await action.execute(
      { showModal } as never,
      ["session-id", "jump"],
      config
    );
    await action.execute(
      { showModal } as never,
      ["session-id", "range"],
      config
    );

    expect(showModal).toHaveBeenCalledTimes(2);
  });

  it("toggles animated mode on, restores on error, and exits back to static", async () => {
    current = session({ view: "board", animated: false, revision: 0 });
    mocks.ownedSession.mockResolvedValue(current);
    const deferUpdate = vi.fn(async () => undefined);

    await action.execute(
      { deferUpdate } as never,
      ["session-id", "animate"],
      config
    );
    expect(current.animated).toBe(true);
    expect(mocks.edit).toHaveBeenCalledTimes(2);

    // Exiting animated mode returns to static via the edit queue.
    await action.execute(
      { deferUpdate } as never,
      ["session-id", "animate"],
      config
    );
    expect(current.animated).toBe(false);

    // A render failure restores the static board.
    mocks.chessView
      .mockResolvedValueOnce({ marker: "board" })
      .mockRejectedValueOnce(new Error("webp boom"))
      .mockResolvedValueOnce({ marker: "board" });
    await action.execute(
      { deferUpdate } as never,
      ["session-id", "animate"],
      config
    );
    expect(current.animated).toBe(false);
    expect(mocks.edit).toHaveBeenLastCalledWith({
      marker: "board",
      notice: "error.animation",
    });
  });

  it("shows the animation when an autoplay move lands while the press is acknowledged", async () => {
    current = session({ view: "board", animated: false, revision: 0 });
    mocks.ownedSession.mockResolvedValue(current);
    mocks.beginButtonEdit.mockImplementationOnce(async () => {
      // The autoplay's last move, drawn before the press stopped it.
      current.ply = 1;
      current.revision = (current.revision ?? 0) + 1;
      return mocks.edit;
    });
    mocks.chessView
      .mockResolvedValueOnce({ marker: "board" })
      .mockResolvedValueOnce({ marker: "animated" });

    await action.execute(
      { deferUpdate: vi.fn() } as never,
      ["session-id", "animate"],
      config
    );

    expect(mocks.edit).toHaveBeenLastCalledWith({ marker: "animated" });
    expect(current.animated).toBe(true);
  });

  it("posts the busy view and the animation through the board's queue", async () => {
    current = session({ view: "board", animated: false, revision: 0 });
    mocks.ownedSession.mockResolvedValue(current);
    const queuedAtEdit: boolean[] = [];
    mocks.edit.mockImplementation(async () => {
      queuedAtEdit.push(mocks.queued);
    });

    await action.execute(
      { deferUpdate: vi.fn() } as never,
      ["session-id", "animate"],
      config
    );

    // Busy view, then the animation: both drawn in the queue.
    expect(queuedAtEdit).toEqual([true, true]);
    mocks.edit.mockImplementation(async () => undefined);
  });

  it("defers silently when an analysis is already pending", async () => {
    current = session({
      view: "board",
      pendingAnalysis: { promise: Promise.resolve(analysis) },
    });
    mocks.ownedSession.mockResolvedValue(current);
    const deferUpdate = vi.fn(async () => undefined);

    await action.execute(
      { deferUpdate } as never,
      ["session-id", "analyse"],
      config
    );

    expect(deferUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.analysesRun).not.toHaveBeenCalled();
  });
});
