import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replyEphemeral: vi.fn(),
  link: vi.fn(),
  getForUser: vi.fn(async () => ({ lichess: "Alice" })),
  accountMessage: vi.fn(() => ({
    components: [],
    flags: 0,
    allowedMentions: { parse: [] },
  })),
  deferUpdate: vi.fn(),
  editReply: vi.fn(),
  reply: vi.fn(),
}));

vi.mock("#lib/discord/reply.js", () => ({
  replyEphemeral: mocks.replyEphemeral,
}));
vi.mock("#modules/chess/services/account.service.js", () => ({
  default: { link: mocks.link, getForUser: mocks.getForUser },
}));
vi.mock("#modules/chess/views.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#modules/chess/views.js")>()),
  accountMessage: mocks.accountMessage,
}));

import accountModal from "./account.modal.js";

const config = { t: (k: string) => k, locale: "fr" } as never;

function modalInteraction(username: string, fromMessage = true) {
  return {
    isModalSubmit: () => true,
    isFromMessage: () => fromMessage,
    user: { id: "u1" },
    fields: { getTextInputValue: () => username },
    deferUpdate: mocks.deferUpdate,
    editReply: mocks.editReply,
    reply: mocks.reply,
  } as never;
}

describe("chess account modal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("links the entered username as unverified and updates the panel", async () => {
    await accountModal.execute(
      modalInteraction("  Alice_99  "),
      ["lichess"],
      config
    );

    expect(mocks.link).toHaveBeenCalledWith("u1", "lichess", "Alice_99", false);
    expect(mocks.deferUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.editReply).toHaveBeenCalledTimes(1);
    expect(mocks.reply).not.toHaveBeenCalled();
  });

  it("replies directly when the modal was not opened from a message", async () => {
    await accountModal.execute(
      modalInteraction("Bob-1", false),
      ["chesscom"],
      config
    );

    expect(mocks.link).toHaveBeenCalledWith("u1", "chesscom", "Bob-1", false);
    expect(mocks.reply).toHaveBeenCalledTimes(1);
    expect(mocks.deferUpdate).not.toHaveBeenCalled();
  });

  it("rejects invalid usernames or unknown platforms", async () => {
    await accountModal.execute(
      modalInteraction("bad name!"),
      ["lichess"],
      config
    );
    await accountModal.execute(modalInteraction("Alice"), ["unknown"], config);

    expect(mocks.link).not.toHaveBeenCalled();
    expect(mocks.replyEphemeral).toHaveBeenCalledTimes(2);
  });
});
