import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import views from "#modules/chess/services/views.service.js";
import { openGame, ownedSession } from "./common.js";
import { respondToButton } from "./response.js";

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-pick",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [sessionId, rawIndex], config) {
    const list = await ownedSession(interaction, sessionId!, config.t);
    if (!list) return;

    const index = Number(rawIndex);
    if (!Number.isInteger(index) || !list.games[index]) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    // The game is listed but its PGN does not parse.
    const session = openGame(list, index);
    if (!session) {
      await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }

    await respondToButton(
      interaction,
      await views.chessView(session, config.t, false)
    );
  },
});
