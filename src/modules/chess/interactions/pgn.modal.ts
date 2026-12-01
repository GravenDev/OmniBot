import { randomUUID } from "node:crypto";
import { type ModalSubmitInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import {
  PGN_FIELD_IDS,
  PGN_MODAL_ID,
} from "#modules/chess/commands/chess.command.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import { summaryOfGame } from "#modules/chess/games/summary.js";
import analyses, {
  analysisErrorKey,
} from "#modules/chess/services/analyses.service.js";
import views from "#modules/chess/services/views.service.js";
import type { ChessMode, ChessSide } from "#modules/chess/types.js";
import {
  analysingMessage,
  errorMessage,
  preparingMessage,
} from "#modules/chess/views.js";
import { openBoard } from "./common.js";
import { startDirectFlow } from "./response.js";

const logger = loggerMaker("chess");
const MODES = new Set<ChessMode>(["view", "report", "analyse"]);
const SIDES = new Set<ChessSide>(["white", "black"]);

export default declareInteractionHandler<ModalSubmitInteraction>({
  customId: PGN_MODAL_ID,
  access: "everyone",
  check: (interaction): interaction is ModalSubmitInteraction =>
    interaction.isModalSubmit(),
  async execute(interaction, [rawMode, rawSide], config) {
    if (!MODES.has(rawMode as ChessMode)) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    const mode = rawMode as ChessMode;
    const side = SIDES.has(rawSide as ChessSide)
      ? (rawSide as ChessSide)
      : "white";

    const pgn = PGN_FIELD_IDS.map((id) =>
      interaction.fields.getTextInputValue(id)
    )
      .filter(Boolean)
      .join("\n");
    const parsed = parseGame(pgn);
    if (!parsed) {
      await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }

    const status =
      mode === "view" ? preparingMessage(config.t) : analysingMessage(config.t);
    const flow = await startDirectFlow(interaction, status);
    try {
      const game = summaryOfGame(parsed, pgn, "pgn", `pgn-${randomUUID()}`);
      const session = openBoard(
        { ownerId: interaction.user.id, mode, side },
        game,
        parsed
      );

      if (mode === "view") {
        await flow.complete(await views.chessView(session, config.t, false));
        return;
      }

      try {
        await analyses.run(session);
      } catch (error) {
        logger.error({ err: error }, "Chess analysis failed on PGN game");
        await flow.fail(errorMessage(config.t, analysisErrorKey(error)));
        return;
      }

      await flow.complete(await views.chessView(session, config.t, false));
    } catch (error) {
      logger.error({ err: error }, "Chess PGN flow failed");
      await flow.fail(errorMessage(config.t, "error.pgn"));
    }
  },
});
