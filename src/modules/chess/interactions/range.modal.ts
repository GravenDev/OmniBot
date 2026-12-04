import type { ModalSubmitInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import { parsePlyRange } from "#modules/chess/moves-range.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import views from "#modules/chess/services/views.service.js";
import type { ChessSession, PlyRange } from "#modules/chess/types.js";
import { editable, withNotice } from "#modules/chess/views.js";
import {
  animatingSessions,
  RANGE_FIELD_ID,
  RANGE_MODAL_ID,
} from "./action.button.js";
import { applyPatch, ownedSession } from "./common.js";

const logger = loggerMaker("chess");

async function acknowledgeModal(
  interaction: ModalSubmitInteraction
): Promise<void> {
  if (interaction.isFromMessage()) {
    await interaction.deferUpdate();
  } else {
    await interaction.deferReply();
  }
}

async function renderRangeAnimation(
  interaction: ModalSubmitInteraction,
  session: ChessSession,
  patch: Partial<ChessSession>,
  t: TFunction
): Promise<void> {
  animatingSessions.add(session.id);
  try {
    await acknowledgeModal(interaction);
    // Stops the autoplay, then reads the revision: a move landing meanwhile
    // is drawn before it, and must not void the animation.
    const startRevision = await autoplay.exclusive(
      session.id,
      async () => session.revision
    );
    try {
      const message = await views.chessView({ ...session, ...patch }, t);
      await autoplay.exclusive(session.id, async () => {
        if (session.revision !== startRevision) return;
        applyPatch(session, patch);
        await interaction.editReply(editable(message));
      });
    } catch (error) {
      logger.error({ err: error }, "Chess range animation failed");
      await autoplay.exclusive(session.id, async () => {
        if (session.revision !== startRevision) return;
        // The board asked for, still, with the reason the animation is missing;
        // the range that failed is not kept for the next 🎬.
        const still = applyPatch(session, {
          ...(patch.view && { view: patch.view }),
          animated: false,
        });
        await interaction.editReply(
          editable(
            withNotice(await views.chessView(still, t), t("error.animation"))
          )
        );
      });
    }
  } finally {
    animatingSessions.delete(session.id);
  }
}

export default declareInteractionHandler<ModalSubmitInteraction>({
  customId: RANGE_MODAL_ID,
  access: "everyone",
  check: (interaction): interaction is ModalSubmitInteraction =>
    interaction.isModalSubmit(),
  async execute(interaction, [sessionId], config) {
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session?.parsed) {
      if (session) await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }

    const total = session.parsed.steps.length;
    const raw = interaction.fields.getTextInputValue(RANGE_FIELD_ID);
    const parsed = parsePlyRange(
      raw,
      total,
      session.parsed.positions[0],
      config.locale
    );
    if (!parsed) {
      await replyEphemeral(interaction, config.t("viewer.rangeInvalid"));
      return;
    }

    if (animatingSessions.has(session.id)) {
      if (interaction.isFromMessage()) await interaction.deferUpdate();
      else await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const range: PlyRange | undefined =
      parsed.from === 1 && parsed.to === total ? undefined : parsed;
    const patch: Partial<ChessSession> =
      session.view === "report"
        ? { view: "board", animated: true, range, locale: config.locale }
        : { animated: true, range, locale: config.locale };
    await renderRangeAnimation(interaction, session, patch, config.t);
  },
});
