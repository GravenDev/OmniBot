import type { ButtonInteraction } from "discord.js";
import { declareInteractionHandler } from "#lib/interaction.js";
import { replyEphemeral } from "#lib/reply.js";
import store from "../services/session.service.js";
import type { ChessSession } from "../types.js";
import { chessView, isMoveAction, movePly } from "../views.js";
import { ownedSession } from "./common.js";
import { editButtonMessage } from "./response.js";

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
    const patch = navigationPatch(action, total, session);
    if (!patch) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const updated = store.update(session.id, patch) ?? session;
    await editButtonMessage(interaction, await chessView(updated, config.t));
  },
});
