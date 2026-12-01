import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { liveMessage } from "#modules/chess/live/views.js";
import snapshots from "#modules/chess/services/live-snapshots.service.js";
import store from "#modules/chess/services/live-store.service.js";
import { isMoveAction, movePly } from "#modules/chess/views.js";
import { editButtonMessage, respondToButton } from "./response.js";

const logger = loggerMaker("chess");

/**
 * The public message belongs to the watcher, not to the member clicking it:
 * every navigation opens an in-memory snapshot, so one member cannot move the
 * board for everyone else and later clicks browse that snapshot, not the live
 * game. The copy's own buttons only edit that copy.
 */
export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-live",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [ref, action, scope, rawPly], config) {
    if (!isMoveAction(action)) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const privateCopy = scope === "e";
    const source = privateCopy
      ? snapshots.get(ref ?? "")
      : await store.get(ref ?? "");
    if (!source) {
      await replyEphemeral(interaction, config.t("error.expired"));
      return;
    }

    const current = Number(rawPly);
    const ply = movePly(
      source.moves.length,
      Number.isInteger(current) ? current : source.moves.length,
      action
    );
    const game = privateCopy
      ? source
      : snapshots.create(source, interaction.user.id);
    const message = await liveMessage(game, config.t, ply, true);

    if (privateCopy) {
      // The copy's buttons edit that copy only; a failed edit still deserves an
      // answer, so fall back to a fresh ephemeral board.
      try {
        await editButtonMessage(interaction, message);
      } catch (err) {
        logger.warn({ err }, "Chess live copy not edited, sent again");
        await interaction.followUp(message);
      }
      return;
    }
    await respondToButton(interaction, message);
  },
});
