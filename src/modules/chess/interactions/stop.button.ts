import { PermissionFlagsBits, type ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { liveMessage } from "#modules/chess/live/views.js";
import store from "#modules/chess/services/live-store.service.js";
import watcher from "#modules/chess/services/watcher.service.js";
import { editable } from "#modules/chess/views.js";

const logger = loggerMaker("chess");

/**
 * Stops a public watch. The member who started it may, and so may a member
 * who manages messages: the board is theirs to moderate like any message.
 */
export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-live-stop",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [id], config) {
    const game = await store.get(id ?? "");
    if (!game) {
      await replyEphemeral(interaction, config.t("error.expired"));
      return;
    }
    const allowed =
      interaction.user.id === game.ownerId ||
      (interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) ??
        false);
    if (!allowed) {
      await replyEphemeral(interaction, config.t("live.stopNotAllowed"));
      return;
    }

    // Acknowledge first: redrawing the board must not eat Discord's 3 s.
    await interaction.deferUpdate();
    try {
      await store.unwatch(game.id);
    } catch (err) {
      // The row is still there: the watch goes on, so say so.
      logger.error({ err }, `Chess watch not stopped | gameId = ${game.id}`);
      await replyEphemeral(interaction, config.t("live.stopFailed"));
      return;
    }
    // Logged once the row is gone, whatever happens to the redraw: who ended
    // a public watch is what a moderator asks first.
    logger.info(
      `Chess watch stopped | gameId = ${game.id} | guildId = ${game.guildId} | by = ${interaction.user.id}`
    );
    await watcher.stopShown(game, async (shown) =>
      interaction.editReply(
        editable(
          await liveMessage(shown, config.t, shown.moves.length, false, {
            stoppedBy: interaction.user.id,
          })
        )
      )
    );
  },
});
