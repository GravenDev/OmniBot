import { beforeEach, describe, expect, it, vi } from "vitest";
import { NO_MENTIONS_REPLY } from "#lib/discord/mentions.js";
import type { ChessSession } from "#modules/chess/types.js";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  replyEphemeral: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/session.service.js", () => ({
  default: { get: mocks.get },
}));
vi.mock("#modules/chess/services/autoplay.service.js", () => ({
  default: { stop: mocks.stop },
}));

import { ownedSession } from "./common.js";

const t = ((key: string, options?: object) =>
  options ? `${key}:${JSON.stringify(options)}` : key) as never;
const interaction = { user: { id: "owner" } } as never;

function session(overrides: Partial<ChessSession> = {}): ChessSession {
  return {
    id: "session-id",
    ownerId: "owner",
    mode: "view",
    view: "board",
    side: "white",
    games: [],
    page: 1,
    ply: 0,
    flipped: false,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

describe("ownedSession", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the session to its owner", async () => {
    const current = session();
    mocks.get.mockReturnValue(current);

    expect(await ownedSession(interaction, "session-id", t)).toBe(current);
    expect(mocks.replyEphemeral).not.toHaveBeenCalled();
  });

  it("answers that an unknown session expired", async () => {
    mocks.get.mockReturnValue(null);

    expect(await ownedSession(interaction, "session-id", t)).toBeNull();
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      "error.expired"
    );
  });

  it("refuses another member without mentioning them", async () => {
    mocks.get.mockReturnValue(session({ ownerId: "someone-else" }));

    expect(await ownedSession(interaction, "session-id", t)).toBeNull();
    expect(mocks.replyEphemeral).toHaveBeenCalledWith(
      interaction,
      'error.notOwner:{"user":"<@someone-else>"}',
      NO_MENTIONS_REPLY
    );
  });

  it("leaves the board's autoplay alone: only a redraw stops it", async () => {
    mocks.get.mockReturnValue(session());

    await ownedSession(interaction, "session-id", t);

    expect(mocks.stop).not.toHaveBeenCalled();
  });
});
