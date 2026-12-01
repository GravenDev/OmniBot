import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import store from "#modules/chess/services/session.service.js";
import views from "#modules/chess/services/views.service.js";
import type { ChessSession } from "#modules/chess/types.js";
import { isMoveAction, movePly } from "#modules/chess/views.js";
import { ownedSession } from "./common.js";
import { queuedButtonEdit } from "./response.js";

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
    if (!navigationPatch(action, total, session)) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const drawn = await queuedButtonEdit(interaction, session.id, async () => {
      // Read in turn: a press queued before this one may have moved the board.
      const live = store.get(session.id);
      const patch = live && navigationPatch(action, total, live);
      if (!patch) return null;
      return views.chessView(store.update(session.id, patch) ?? live, config.t);
    });
    if (!drawn) await replyEphemeral(interaction, config.t("error.expired"));
  },
});
