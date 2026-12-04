import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import animations from "#modules/chess/services/animations.service.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import store from "#modules/chess/services/session.service.js";
import views from "#modules/chess/services/views.service.js";
import type { ChessSession } from "#modules/chess/types.js";
import { isMoveAction, movePly, withNotice } from "#modules/chess/views.js";
import { applyPatch, ownedSession } from "./common.js";
import { beginButtonEdit, queuedButtonEdit } from "./response.js";

const logger = loggerMaker("chess");

function navigationPatch(
  action: string | undefined,
  total: number,
  session: ChessSession
): Partial<ChessSession> | null {
  if (action === "flip") return { flipped: !session.flipped };
  if (isMoveAction(action)) {
    return { ply: movePly(total, session.ply, action) };
  }
  return null;
}

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-nav",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [sessionId, action], config) {
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session?.parsed) {
      if (session) await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }

    const total = session.parsed.steps.length;
    const initialPatch = navigationPatch(action, total, session);
    if (!initialPatch) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    if (action === "flip" && session.animated) {
      if (animations.isMaking(session.id)) {
        await interaction.deferUpdate();
        return;
      }
      animations.start(session.id);
      const startRevision = session.revision;
      try {
        const edit = await beginButtonEdit(interaction);
        try {
          const animated = await views.chessView(
            { ...session, ...initialPatch },
            config.t
          );
          await autoplay.exclusive(session.id, async () => {
            if (session.revision !== startRevision) return;
            applyPatch(session, initialPatch);
            await edit(animated);
          });
        } catch (error) {
          logger.error({ err: error }, "Chess flip animation failed");
          await autoplay.exclusive(session.id, async () => {
            if (session.revision !== startRevision) return;
            const still = applyPatch(session, {
              ...initialPatch,
              animated: false,
            });
            await edit(
              withNotice(
                await views.chessView(still, config.t),
                config.t("error.animation")
              )
            );
          });
        }
      } finally {
        animations.finish(session.id);
      }
      return;
    }

    const drawn = await queuedButtonEdit(interaction, session.id, async () => {
      // Read in turn: a press queued before this one may have moved the board.
      const live = store.get(session.id);
      const patch = live && navigationPatch(action, total, live);
      if (!patch) return null;
      return views.chessView(applyPatch(live, patch), config.t);
    });
    if (!drawn) await replyEphemeral(interaction, config.t("error.expired"));
  },
});
