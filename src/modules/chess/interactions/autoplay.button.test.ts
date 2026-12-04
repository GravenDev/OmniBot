import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoplayRun } from "#modules/chess/services/autoplay.service.js";
import type { ChessSession } from "#modules/chess/types.js";

const mocks = vi.hoisted(() => {
  const edit = vi.fn(async () => undefined);
  return {
    ownedSession: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    start: vi.fn(async (_run: AutoplayRun, first: () => Promise<void>) =>
      first()
    ),
    edit,
    earlyButtonEdit: vi.fn(async () => edit),
    editButtonMessage: vi.fn(),
    queuedButtonEdit: vi.fn(
      async (pressed: unknown, _id: string, render: () => Promise<unknown>) => {
        await mocks.editButtonMessage(pressed, await render());
      }
    ),
    replyEphemeral: vi.fn(),
    chessView: vi.fn(
      async (
        session: ChessSession,
        _t: unknown,
        _ephemeral?: boolean,
        options?: { playing?: boolean }
      ) => ({
        view: session.view,
        ply: session.ply,
        playing: options?.playing ?? false,
      })
    ),
  };
});

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/session.service.js", () => ({
  default: { get: mocks.get, update: mocks.update },
}));
vi.mock("#modules/chess/services/autoplay.service.js", () => ({
  default: { start: mocks.start },
}));
vi.mock("#modules/chess/services/views.service.js", () => ({
  default: { chessView: mocks.chessView },
}));
vi.mock("./common.js", () => ({ ownedSession: mocks.ownedSession }));
vi.mock("./response.js", () => ({
  earlyButtonEdit: mocks.earlyButtonEdit,
  queuedButtonEdit: mocks.queuedButtonEdit,
}));

import animations from "#modules/chess/services/animations.service.js";
import autoplayButton from "./autoplay.button.js";

const config = { t: ((key: string) => key) as never } as never;
const createdTimestamp = 1_000_000;
const interaction = {
  user: { id: "owner" },
  guildId: "guild",
  createdTimestamp,
} as never;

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
      steps: Array.from({ length: 3 }, () => ({})),
      positions: [],
    } as never,
    page: 1,
    ply: 1,
    flipped: false,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

/** The run handed to the service by the last ▶ press. */
function startedRun(): AutoplayRun {
  return mocks.start.mock.calls.at(-1)![0] as AutoplayRun;
}

describe("chess autoplay button", () => {
  let current: ChessSession;

  beforeEach(() => {
    vi.clearAllMocks();
    current = session();
    mocks.ownedSession.mockImplementation(async () => current);
    mocks.get.mockImplementation(() => current);
    mocks.update.mockImplementation(
      (_id: string, patch: Partial<ChessSession>) =>
        Object.assign(current, patch)
    );
  });

  it("does not play while the board's animation is being made", async () => {
    animations.start("session-id");
    const deferUpdate = vi.fn(async () => undefined);
    try {
      await autoplayButton.execute(
        { ...(interaction as object), deferUpdate } as never,
        ["session-id", "play"],
        config
      );
    } finally {
      animations.finish("session-id");
    }

    expect(deferUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("does not play a board its animation reached first", async () => {
    mocks.get.mockImplementation(() => ({ ...current, animated: true }));

    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(mocks.edit).not.toHaveBeenCalled();
  });

  it("shows the pause button and starts playing for the member", async () => {
    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(mocks.edit).toHaveBeenCalledWith({
      view: "board",
      ply: 1,
      playing: true,
    });
    expect(startedRun()).toMatchObject({
      memberId: "owner",
      guildId: "guild",
      sessionId: "session-id",
      // A minute short of the interaction token's 15.
      deadline: createdTimestamp + 14 * 60_000,
    });
  });

  it("starts playing before acknowledging the press, so a button pressed meanwhile stops it", async () => {
    let acknowledge: () => void = () => undefined;
    mocks.earlyButtonEdit.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (acknowledge = resolve));
      return mocks.edit;
    });

    const pressed = autoplayButton.execute(
      interaction,
      ["session-id", "play"],
      config
    );
    await vi.waitFor(() => expect(mocks.earlyButtonEdit).toHaveBeenCalled());

    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(mocks.edit).not.toHaveBeenCalled();
    acknowledge();
    await pressed;
    expect(mocks.edit).toHaveBeenCalledWith({
      view: "board",
      ply: 1,
      playing: true,
    });
  });

  it("plays again from the start once at the last move", async () => {
    current = session({ ply: 3 });

    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(mocks.update).toHaveBeenCalledWith("session-id", { ply: 0 });
    expect(mocks.edit).toHaveBeenCalledWith(
      expect.objectContaining({ ply: 0, playing: true })
    );
  });

  it("keeps the last move when the press could not be acknowledged", async () => {
    current = session({ ply: 3 });
    mocks.earlyButtonEdit.mockRejectedValueOnce(
      new Error("Unknown interaction")
    );

    await expect(
      autoplayButton.execute(interaction, ["session-id", "play"], config)
    ).rejects.toThrow("Unknown interaction");

    expect(mocks.update).not.toHaveBeenCalled();
    expect(current.ply).toBe(3);
  });

  it.each([
    ["turned into the report", { view: "report" as const }],
    [
      "no move to play",
      { parsed: { headers: new Map(), steps: [], positions: [] } as never },
    ],
  ])(
    "plays nothing when the board has %s by the press's turn",
    async (_case, change) => {
      mocks.earlyButtonEdit.mockImplementationOnce(async () => {
        Object.assign(current, change);
        return mocks.edit;
      });

      await autoplayButton.execute(interaction, ["session-id", "play"], config);

      expect(await mocks.start.mock.results[0]!.value).toBe(false);
      expect(mocks.edit).not.toHaveBeenCalled();
      expect(mocks.replyEphemeral).not.toHaveBeenCalled();
    }
  );

  it("plays nothing when the session is gone by the press's turn", async () => {
    mocks.get.mockReturnValue(null);

    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(await mocks.start.mock.results[0]!.value).toBe(false);
    expect(mocks.edit).not.toHaveBeenCalled();
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.expired"
    );
  });

  it("draws the next move at each step, the analyse tab included", async () => {
    current = session({ view: "analyse" });
    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(await startedRun().advance(() => true)).toBe(true);

    expect(mocks.update).toHaveBeenCalledWith("session-id", { ply: 2 });
    expect(mocks.edit).toHaveBeenLastCalledWith({
      view: "analyse",
      ply: 2,
      playing: true,
    });
  });

  it("gives the play button back on the last move", async () => {
    current = session({ ply: 2 });
    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(await startedRun().advance(() => true)).toBe(false);

    expect(mocks.edit).toHaveBeenLastCalledWith({
      view: "board",
      ply: 3,
      playing: false,
    });
  });

  it("draws nothing once stopped meanwhile", async () => {
    await autoplayButton.execute(interaction, ["session-id", "play"], config);
    mocks.edit.mockClear();

    expect(await startedRun().advance(() => false)).toBe(false);

    expect(mocks.edit).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(current.ply).toBe(1);
  });

  it("ends without drawing once the board turned into the report", async () => {
    await autoplayButton.execute(interaction, ["session-id", "play"], config);
    mocks.edit.mockClear();
    current.view = "report";

    expect(await startedRun().advance(() => true)).toBe(false);

    expect(mocks.edit).not.toHaveBeenCalled();
    expect(current.ply).toBe(1);
  });

  it("ends when the session expired or was evicted", async () => {
    await autoplayButton.execute(interaction, ["session-id", "play"], config);
    mocks.edit.mockClear();
    mocks.get.mockReturnValue(null);

    expect(await startedRun().advance(() => true)).toBe(false);
    await startedRun().settle();

    expect(mocks.edit).not.toHaveBeenCalled();
  });

  it("settles on the board as it stands, with the play button", async () => {
    await autoplayButton.execute(interaction, ["session-id", "play"], config);
    current.ply = 2;

    await startedRun().settle();

    expect(mocks.edit).toHaveBeenLastCalledWith({
      view: "board",
      ply: 2,
      playing: false,
    });
  });

  it("settles on the tab it played, not on a result opened meanwhile", async () => {
    await autoplayButton.execute(interaction, ["session-id", "play"], config);
    // An analysis finished while it played; its result went out apart.
    current.view = "report";

    await startedRun().settle();

    expect(mocks.edit).toHaveBeenLastCalledWith({
      view: "board",
      ply: 1,
      playing: false,
    });
  });

  it("pauses on the move shown", async () => {
    await autoplayButton.execute(interaction, ["session-id", "pause"], config);

    expect(mocks.start).not.toHaveBeenCalled();
    // After any ply still being drawn, which would otherwise land last.
    expect(mocks.queuedButtonEdit).toHaveBeenCalledWith(
      interaction,
      "session-id",
      expect.any(Function)
    );
    expect(mocks.editButtonMessage).toHaveBeenCalledWith(interaction, {
      view: "board",
      ply: 1,
      playing: false,
    });
  });

  it("does not play the report, which has no board", async () => {
    current = session({ view: "report" });

    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.invalid"
    );
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.queuedButtonEdit).not.toHaveBeenCalled();
  });

  it("rejects an unknown action before reading the session", async () => {
    await autoplayButton.execute(interaction, ["session-id", "rewind"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.invalid"
    );
    expect(mocks.ownedSession).not.toHaveBeenCalled();
  });

  it("asks for a PGN on an unparsed session", async () => {
    current = session({ parsed: undefined });

    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(mocks.replyEphemeral).toHaveBeenCalledWith(interaction, "error.pgn");
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("does nothing for an expired session or another member", async () => {
    mocks.ownedSession.mockResolvedValue(null);

    await autoplayButton.execute(interaction, ["session-id", "play"], config);

    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.edit).not.toHaveBeenCalled();
  });
});
