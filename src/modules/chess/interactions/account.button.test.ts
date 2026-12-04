import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replyEphemeral: vi.fn(),
  unlink: vi.fn(),
  getForUser: vi.fn(async () => ({})),
  editButtonMessage: vi.fn(),
  accountMessage: vi.fn(() => ({ marker: "account" })),
  showModal: vi.fn(),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/account.service.js", () => ({
  default: { unlink: mocks.unlink, getForUser: mocks.getForUser },
}));
vi.mock("#modules/chess/views.js", () => ({
  accountMessage: mocks.accountMessage,
}));
vi.mock("./response.js", () => ({
  editButtonMessage: mocks.editButtonMessage,
}));

import accountButton, { ACCOUNT_MODAL_ID } from "./account.button.js";

const config = { t: (k: string) => k, locale: "fr" } as never;
const interaction = {
  isButton: () => true,
  user: { id: "u1" },
  showModal: mocks.showModal,
} as never;

describe("chess account button", () => {
  beforeEach(() => vi.clearAllMocks());

  it("opens the username modal on link", async () => {
    await accountButton.execute(interaction, ["link", "lichess"], config);
    expect(mocks.showModal).toHaveBeenCalledTimes(1);
    const modal = mocks.showModal.mock.calls[0]?.[0] as {
      toJSON: () => { custom_id: string };
    };
    expect(modal.toJSON().custom_id).toBe(`${ACCOUNT_MODAL_ID}:lichess`);
    expect(mocks.unlink).not.toHaveBeenCalled();
  });

  it("unlinks a platform and refreshes the panel", async () => {
    await accountButton.execute(interaction, ["unlink", "lichess"], config);
    expect(mocks.unlink).toHaveBeenCalledWith("u1", "lichess");
    expect(mocks.editButtonMessage).toHaveBeenCalledWith(interaction, {
      marker: "account",
    });
  });

  it("rejects invalid actions or platforms", async () => {
    await accountButton.execute(interaction, ["unlink", "bad"], config);
    await accountButton.execute(interaction, ["unknown", "lichess"], config);
    expect(mocks.replyEphemeral).toHaveBeenCalledTimes(2);
    expect(mocks.editButtonMessage).not.toHaveBeenCalled();
    expect(mocks.showModal).not.toHaveBeenCalled();
  });
});
