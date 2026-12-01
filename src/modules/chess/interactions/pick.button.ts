import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import analyses, {
  analysisErrorKey,
} from "#modules/chess/services/analyses.service.js";
import views from "#modules/chess/services/views.service.js";
import { analysingMessage, errorMessage } from "#modules/chess/views.js";
import { openGame, ownedSession } from "./common.js";
import { deferWithEphemeralStatus, respondToButton } from "./response.js";

const logger = loggerMaker("chess");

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

    // A freshly opened board has no analysis yet: only view mode skips it.
    if (session.mode === "view") {
      await respondToButton(
        interaction,
        await views.chessView(session, config.t, false)
      );
      return;
    }

    const flow = await deferWithEphemeralStatus(
      interaction,
      analysingMessage(config.t)
    );
    try {
      await analyses.run(session);
    } catch (error) {
      logger.error(
        { err: error },
        "Chess analysis failed after game selection"
      );
      await flow.fail(errorMessage(config.t, analysisErrorKey(error)));
      return;
    }

    const result = await views.chessView(session, config.t, false);
    try {
      await flow.complete(result);
    } catch (error) {
      // The analysis is valid: a failed message edit must not discard it.
      // Creating a fresh message always works where editing may not.
      logger.error(
        { err: error },
        "Chess result message update failed after game selection"
      );
      await interaction.followUp(result);
    }
  },
});
