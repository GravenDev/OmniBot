import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replyEphemeral: vi.fn(),
  unlink: vi.fn(),
  getForUser: vi.fn(async () => ({})),
  createAuthorizationUrl: vi.fn(() => "https://lichess.org/oauth"),
  editButtonMessage: vi.fn(),
  accountMessage: vi.fn(() => ({ marker: "account" })),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/account.service.js", () => ({
  default: { unlink: mocks.unlink, getForUser: mocks.getForUser },
}));
vi.mock("#modules/chess/services/oauth.service.js", () => ({
  default: { createAuthorizationUrl: mocks.createAuthorizationUrl },
}));
vi.mock("#modules/chess/views.js", () => ({
  accountMessage: mocks.accountMessage,
}));
vi.mock("./response.js", () => ({
  editButtonMessage: mocks.editButtonMessage,
}));

import accountButton, { authUrlsFor } from "./account.button.js";

const config = { t: (k: string) => k, locale: "fr" } as never;
const interaction = {
  isButton: () => true,
  user: { id: "u1" },
} as never;

describe("chess account button", () => {
  beforeEach(() => vi.clearAllMocks());

  it("builds auth URLs only for unlinked platforms", () => {
    expect(authUrlsFor("u1", { lichess: "Alice" }, "fr")).toEqual({
      lichess: null,
      chesscom: "https://lichess.org/oauth",
    });
  });

  it("unlinks a platform and refreshes the panel", async () => {
    await accountButton.execute(interaction, ["unlink", "lichess"], config);
    expect(mocks.unlink).toHaveBeenCalledWith("u1", "lichess");
    expect(mocks.editButtonMessage).toHaveBeenCalledWith(interaction, {
      marker: "account",
    });
  });

  it("refreshes the panel without unlinking", async () => {
    await accountButton.execute(interaction, ["refresh"], config);
    expect(mocks.unlink).not.toHaveBeenCalled();
    expect(mocks.editButtonMessage).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid actions or platforms", async () => {
    await accountButton.execute(interaction, ["unlink", "bad"], config);
    await accountButton.execute(interaction, ["unknown"], config);
    expect(mocks.replyEphemeral).toHaveBeenCalledTimes(2);
    expect(mocks.editButtonMessage).not.toHaveBeenCalled();
  });
});
