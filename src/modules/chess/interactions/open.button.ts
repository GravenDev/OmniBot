import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import store from "#modules/chess/services/session.service.js";
import sites from "#modules/chess/services/sites.service.js";
import views from "#modules/chess/services/views.service.js";
import { fetchErrorKey } from "#modules/chess/services/watches.service.js";
import { errorMessage, preparingMessage } from "#modules/chess/views.js";
import { openBoard } from "./common.js";
import { deferWithEphemeralStatus } from "./response.js";

const logger = loggerMaker("chess");

function gameUrlFromParts(
  source: string | undefined,
  kind: string | undefined,
  gameId: string | undefined
): string | null {
  if (!gameId || !/^[\w-]+$/.test(gameId)) return null;
  if (source === "lichess") return `https://lichess.org/${gameId}`;
  if (source === "chesscom" && (kind === "live" || kind === "daily")) {
    return `https://www.chess.com/game/${kind}/${gameId}`;
  }
  return null;
}

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-live-open",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [source, kind, gameId, flippedFlag], config) {
    const url = gameUrlFromParts(source, kind, gameId);
    if (!url) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const flow = await deferWithEphemeralStatus(
      interaction,
      preparingMessage(config.t)
    );
    try {
      const game = await sites.fetchGameFromUrl(url);
      const parsed = parseGame(game.pgn);
      if (!parsed) {
        await flow.fail(errorMessage(config.t, "error.pgn"));
        return;
      }
      const side = flippedFlag === "1" ? "black" : "white";
      const session = openBoard(
        { ownerId: interaction.user.id, mode: "view", side },
        game,
        parsed
      );
      if (flippedFlag === "1") {
        store.update(session.id, { flipped: true });
      }
      await flow.complete(await views.chessView(session, config.t, false));
    } catch (error) {
      logger.error({ err: error }, "Opening finished live game failed");
      await flow.fail(errorMessage(config.t, fetchErrorKey(error, "url")));
    }
  },
});
