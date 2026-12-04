import type { ModalSubmitInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { parseMoveTarget } from "#modules/chess/moves-range.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import views from "#modules/chess/services/views.service.js";
import { editable } from "#modules/chess/views.js";
import { JUMP_FIELD_ID, JUMP_MODAL_ID } from "./action.button.js";
import { applyPatch, ownedSession } from "./common.js";

export default declareInteractionHandler<ModalSubmitInteraction>({
  customId: JUMP_MODAL_ID,
  access: "everyone",
  check: (interaction): interaction is ModalSubmitInteraction =>
    interaction.isModalSubmit(),
  async execute(interaction, [sessionId], config) {
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session?.parsed) {
      if (session) await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }

    const raw = interaction.fields.getTextInputValue(JUMP_FIELD_ID);
    const target = parseMoveTarget(
      raw,
      session.parsed.steps.length,
      session.parsed.positions[0],
      config.locale
    );
    if (target === null) {
      await replyEphemeral(interaction, config.t("viewer.jumpInvalid"));
      return;
    }

    // Acknowledged first: the queue may hold an edit longer than Discord's
    // 3 seconds to answer a modal.
    if (interaction.isFromMessage()) {
      await interaction.deferUpdate();
    } else {
      await interaction.deferReply();
    }
    await autoplay.exclusive(session.id, async () => {
      const updated = applyPatch(session, { ply: target, animated: false });
      const targetRevision = updated.revision;
      const snapshot = { ...updated };
      const view = await views.chessView(snapshot, config.t);
      if (session.revision !== targetRevision) return;
      await interaction.editReply(editable(view));
    });
  },
});
