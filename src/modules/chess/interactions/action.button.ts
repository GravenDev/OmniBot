import type { ButtonInteraction } from "discord.js";
import { declareInteractionHandler } from "#lib/interaction.js";
import { loggerMaker } from "#lib/logger.js";
import { replyEphemeral } from "#lib/reply.js";
import { analysisErrorKey, runAnalysis } from "../analysis/run.js";
import store from "../services/session.service.js";
import type { ChessSession, ChessView } from "../types.js";
import { chessView, withNotice } from "../views.js";
import { ownedSession } from "./common.js";
import { beginButtonEdit, editButtonMessage } from "./response.js";

const logger = loggerMaker("chess");

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-action",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [sessionId, action], config) {
    if (!["analyse", "report", "board", "opponent"].includes(action ?? "")) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session) return;
    if (!session.parsed) {
      await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }

    if (action === "opponent" && !session.analysis) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    // The opponent's tab is the same report, from the other side.
    const patch: Partial<ChessSession> =
      action === "opponent"
        ? { side: session.side === "white" ? "black" : "white", view: "report" }
        : { view: action as ChessView };
    if (action === "board" || session.analysis) {
      store.update(session.id, patch);
      await editButtonMessage(interaction, await chessView(session, config.t));
      return;
    }

    // Neither analysis tab can render before the engine has run: show the game
    // with the status container in the meantime, then open the requested tab.
    store.update(session.id, { view: "board" });
    const current = await chessView(session, config.t);
    const edit = await beginButtonEdit(interaction);
    await edit(withNotice(current, config.t("viewer.analysing")));
    try {
      await runAnalysis(session);
    } catch (error) {
      logger.error({ err: error }, "Chess analysis failed from viewer");
      await edit(withNotice(current, config.t(analysisErrorKey(error))));
      return;
    }

    // Evicted during the analysis, the session still answers this click; its
    // next one says it expired.
    if (!store.update(session.id, patch)) Object.assign(session, patch);
    const result = await chessView(session, config.t);
    try {
      await edit(result);
    } catch (error) {
      // Only a failed edit falls back to a fresh message: the analysis is
      // valid and must not be lost because Discord refused the edit.
      logger.error(
        { err: error },
        "Chess result message update failed from viewer"
      );
      await interaction.followUp(result);
    }
  },
});
