import type { ButtonInteraction, ModalSubmitInteraction } from "discord.js";
import { editable, type ChessMessage } from "../views.js";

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

/** Edits the message a button came from, whatever its visibility. */
export async function editButtonMessage(
  interaction: ButtonInteraction,
  message: ChessMessage
): Promise<void> {
  const edit = await beginButtonEdit(interaction);
  await edit(message);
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
