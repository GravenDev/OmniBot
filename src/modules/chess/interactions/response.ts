import type { ButtonInteraction, ModalSubmitInteraction } from "discord.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import { editable, type ChessMessage } from "#modules/chess/views.js";

/** A status shown while the work runs, then replaced by its outcome. */
export interface StatusFlow {
  /** Removes the status and posts the result in a message of its own. */
  complete(result: ChessMessage): Promise<void>;
  /** Turns the status into the error. */
  fail(error: ChessMessage): Promise<void>;
}

/** Acknowledge a button once, then allow several edits of its message. */
export async function beginButtonEdit(
  interaction: ButtonInteraction
): Promise<(message: ChessMessage) => Promise<void>> {
  const deferred = await interaction.deferUpdate();
  return async (message) => {
    await deferred.edit(editable(message));
  };
}

/**
 * Acknowledges a button now, within Discord's 3 seconds, for edits drawn
 * later: each awaits the acknowledgement and fails with it.
 */
export function earlyButtonEdit(
  interaction: ButtonInteraction
): Promise<(message: ChessMessage) => Promise<void>> {
  const acknowledged = beginButtonEdit(interaction);
  // Awaited later by every edit, which sees the failure; until then, an
  // unawaited refusal must not crash the process.
  acknowledged.catch(() => undefined);
  return acknowledged;
}

/** Edits the message a button came from, whatever its visibility. */
export async function editButtonMessage(
  interaction: ButtonInteraction,
  message: ChessMessage
): Promise<void> {
  const edit = await beginButtonEdit(interaction);
  await edit(message);
}

/**
 * Redraws a board session from a button. The press is acknowledged at once,
 * within Discord's 3 seconds; the board's autoplay stops now, and `render`,
 * which applies the press to the session as it stands by then, then the edit
 * wait for any edit of the board already on its way. `render` gives null when
 * the session is gone: nothing is drawn, and null comes back. Otherwise the
 * edit comes back, for a later redraw of the same message.
 */
export async function queuedButtonEdit(
  interaction: ButtonInteraction,
  sessionId: string,
  render: () => Promise<ChessMessage | null>
): Promise<((message: ChessMessage) => Promise<void>) | null> {
  const acknowledged = earlyButtonEdit(interaction);
  return autoplay.exclusive(sessionId, async () => {
    // Acknowledged first: unacknowledged, the press changes nothing, and a
    // failed render after it can still be answered with a follow-up.
    const edit = await acknowledged;
    const message = await render();
    if (!message) return null;
    await edit(message);
    return edit;
  });
}

/**
 * Acknowledges a button without changing the message it came from, and sends
 * `message` in a message of its own.
 */
export async function respondToButton(
  interaction: ButtonInteraction,
  message: ChessMessage
): Promise<void> {
  await interaction.deferUpdate();
  await interaction.followUp(message);
}

/**
 * Acknowledges the button and starts an ephemeral status next to it; the
 * list the button came from stays where it is.
 */
export async function deferWithEphemeralStatus(
  interaction: ButtonInteraction,
  status: ChessMessage
): Promise<StatusFlow> {
  await interaction.deferUpdate();
  const { id } = await interaction.followUp(status);
  // Ephemeral messages exist only for their member: `Message#edit` and
  // `Message#delete` go through the channel endpoint and Discord answers with
  // `Unknown Message`. The interaction's own webhook is the supported way to
  // change a message this interaction created.
  return {
    async complete(result) {
      await interaction.webhook.deleteMessage(id);
      await interaction.followUp(result);
    },
    async fail(error) {
      await interaction.webhook.editMessage(id, editable(error));
    },
  };
}

/**
 * Acknowledges a modal before a slow edit: one sent from a board updates that
 * message, one from a command answers with a reply of its own.
 */
export async function acknowledgeModal(
  interaction: ModalSubmitInteraction
): Promise<void> {
  if (interaction.isFromMessage()) {
    await interaction.deferUpdate();
  } else {
    await interaction.deferReply();
  }
}

/** Acknowledges a modal with an ephemeral status, then returns a public result. */
export async function startDirectFlow(
  interaction: ModalSubmitInteraction,
  status: ChessMessage
): Promise<StatusFlow> {
  // `reply()` resolves to an InteractionResponse whose id is the
  // interaction's, not the status message's: address the original response
  // itself instead of an id Discord would answer with Unknown Message.
  await interaction.reply(status);
  return {
    async complete(result) {
      await interaction.deleteReply();
      await interaction.followUp(result);
    },
    async fail(error) {
      await interaction.editReply(editable(error));
    },
  };
}
