import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import store from "#modules/chess/services/session.service.js";
import { editable, type ChessMessage } from "#modules/chess/views.js";
import {
  beginButtonEdit,
  deferWithEphemeralStatus,
  earlyButtonEdit,
  editButtonMessage,
  queuedButtonEdit,
  respondToButton,
  startDirectFlow,
} from "./response.js";

const ephemeral: ChessMessage = {
  components: [],
  flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  allowedMentions: { parse: [] },
};
const publicMessage: ChessMessage = {
  components: [],
  flags: MessageFlags.IsComponentsV2,
  allowedMentions: { parse: [] },
};

function interaction(originalEphemeral: boolean) {
  const edit = vi.fn(async () => undefined);
  const deferred = { edit };
  const deferUpdate = vi.fn(async () => deferred);
  const webhook = {
    editMessage: vi.fn(async () => undefined),
    deleteMessage: vi.fn(async () => undefined),
  };
  const followUp = vi.fn(async () => ({ id: "status-id" }));
  return {
    message: { flags: { has: vi.fn(() => originalEphemeral) } },
    deferUpdate,
    followUp,
    deferred,
    webhook,
  };
}

describe("button responses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reuses one acknowledgement for several edits of the same message", async () => {
    const fake = interaction(true);
    const edit = await beginButtonEdit(fake as never);
    await edit(ephemeral);
    await edit(publicMessage);

    expect(fake.deferUpdate).toHaveBeenCalledTimes(1);
    expect(fake.deferred.edit).toHaveBeenCalledTimes(2);
    expect(fake.followUp).not.toHaveBeenCalled();
  });

  it("replaces an ephemeral board while navigating it", async () => {
    const fake = interaction(true);
    await editButtonMessage(fake as never, ephemeral);
    expect(fake.deferred.edit).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.IsComponentsV2 })
    );
    expect(fake.followUp).not.toHaveBeenCalled();
  });

  it("edits the board itself when navigating a public message", async () => {
    const fake = interaction(false);
    await editButtonMessage(fake as never, ephemeral);
    expect(fake.deferred.edit).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.IsComponentsV2 })
    );
    expect(fake.followUp).not.toHaveBeenCalled();
  });

  it("follows up an ephemeral message with a public selected game", async () => {
    const fake = interaction(true);
    await respondToButton(fake as never, publicMessage);
    expect(fake.deferUpdate).toHaveBeenCalled();
    expect(fake.deferred.edit).not.toHaveBeenCalled();
    expect(fake.followUp).toHaveBeenCalledWith(publicMessage);
  });

  it("deletes the status when a public result follows a list pick", async () => {
    const fake = interaction(true);
    const flow = await deferWithEphemeralStatus(fake as never, ephemeral);
    await flow.complete(publicMessage);
    expect(fake.webhook.deleteMessage).toHaveBeenCalledWith("status-id");
    expect(fake.followUp).toHaveBeenLastCalledWith(publicMessage);
  });

  it("turns the status of a list pick into the error, through the webhook", async () => {
    const fake = interaction(true);
    const flow = await deferWithEphemeralStatus(fake as never, ephemeral);
    await flow.fail(ephemeral);
    expect(fake.webhook.editMessage).toHaveBeenCalledWith(
      "status-id",
      expect.objectContaining({ flags: MessageFlags.IsComponentsV2 })
    );
  });
});

describe("startDirectFlow", () => {
  // discord.js answers `reply()` with an InteractionResponse whose id is the
  // interaction's own id, not the posted message's: Discord refuses it.
  function modal() {
    const unknownMessage = async (id: string) => {
      if (id === "interaction-id") throw new Error("Unknown Message");
    };
    return {
      id: "interaction-id",
      reply: vi.fn(async () => ({ id: "interaction-id" })),
      deleteReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      followUp: vi.fn(async () => ({ id: "result-id" })),
      webhook: {
        editMessage: vi.fn(unknownMessage),
        deleteMessage: vi.fn(unknownMessage),
      },
    };
  }

  it("replaces the status with the public result", async () => {
    const fake = modal();
    const flow = await startDirectFlow(fake as never, ephemeral);
    await flow.complete(publicMessage);

    expect(fake.deleteReply).toHaveBeenCalledTimes(1);
    expect(fake.followUp).toHaveBeenCalledWith(publicMessage);
  });

  it("turns the status into the error", async () => {
    const fake = modal();
    const flow = await startDirectFlow(fake as never, ephemeral);
    await flow.fail(ephemeral);

    expect(fake.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.IsComponentsV2 })
    );
  });
});

describe("early button edits", () => {
  it("acknowledges at once, and keeps a refusal for whoever awaits it", async () => {
    const fake = interaction(false);
    fake.deferUpdate.mockRejectedValueOnce(new Error("Unknown interaction"));

    const acknowledged = earlyButtonEdit(fake as never);
    expect(fake.deferUpdate).toHaveBeenCalledTimes(1);
    // Left unawaited a while, the refusal must not be reported as unhandled.
    await new Promise((resolve) => setTimeout(resolve, 0));

    await expect(acknowledged).rejects.toThrow("Unknown interaction");
  });
});

describe("queued board edits", () => {
  const render = async () => publicMessage;

  /** A press whose edit waits until released. */
  function slowPress(releases: (() => void)[]) {
    const fake = interaction(false);
    fake.deferred.edit.mockImplementation(
      () =>
        new Promise<undefined>((resolve) =>
          releases.push(() => resolve(undefined))
        )
    );
    return fake;
  }

  it("acknowledges every press at once, and edits the board one press at a time", async () => {
    const releases: (() => void)[] = [];
    const presses = [
      slowPress(releases),
      slowPress(releases),
      slowPress(releases),
    ];

    const edits = presses.map((fake) =>
      queuedButtonEdit(fake as never, "session", render)
    );
    await vi.waitFor(() => expect(releases).toHaveLength(1));

    for (const fake of presses) expect(fake.deferUpdate).toHaveBeenCalled();
    expect(presses[1]!.deferred.edit).not.toHaveBeenCalled();
    releases[0]!();
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[1]!();
    await vi.waitFor(() => expect(releases).toHaveLength(3));
    releases[2]!();
    await Promise.all(edits);
  });

  it("draws only once the press is acknowledged, so a failed draw can still be answered", async () => {
    const fake = interaction(false);
    let acknowledged = false;
    fake.deferUpdate.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      acknowledged = true;
      return fake.deferred;
    });
    const seen: boolean[] = [];
    const failing = vi.fn(async (): Promise<ChessMessage> => {
      seen.push(acknowledged);
      throw new Error("render");
    });

    await expect(
      queuedButtonEdit(fake as never, "session", failing)
    ).rejects.toThrow("render");

    expect(seen).toEqual([true]);
  });

  it("neither draws nor changes the session when the press could not be acknowledged", async () => {
    const fake = interaction(false);
    fake.deferUpdate.mockRejectedValueOnce(new Error("Unknown interaction"));
    const patching = vi.fn(async () => publicMessage);

    await expect(
      queuedButtonEdit(fake as never, "session", patching)
    ).rejects.toThrow("Unknown interaction");

    expect(patching).not.toHaveBeenCalled();
    expect(fake.deferred.edit).not.toHaveBeenCalled();
  });

  it("draws nothing for a session gone by its turn", async () => {
    const fake = interaction(false);

    expect(
      await queuedButtonEdit(fake as never, "session", async () => null)
    ).toBeNull();
    expect(fake.deferred.edit).not.toHaveBeenCalled();
  });

  it("acknowledges a press while another edit of the board is on its way", async () => {
    let land: () => void = () => undefined;
    const inFlight = store.queueEdit(
      "session",
      () => new Promise<void>((resolve) => (land = resolve))
    );
    const fake = interaction(false);

    const edit = queuedButtonEdit(fake as never, "session", render);
    await vi.waitFor(() => expect(fake.deferUpdate).toHaveBeenCalled());

    expect(fake.deferred.edit).not.toHaveBeenCalled();
    land();
    await inFlight;
    await edit;
    expect(fake.deferred.edit).toHaveBeenCalledWith(editable(publicMessage));
  });
});
