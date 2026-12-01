import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import analyses, {
  analysisErrorKey,
} from "#modules/chess/services/analyses.service.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import store from "#modules/chess/services/session.service.js";
import views from "#modules/chess/services/views.service.js";
import type { ChessSession, ChessView } from "#modules/chess/types.js";
import { type ChessMessage, withNotice } from "#modules/chess/views.js";
import { ownedSession } from "./common.js";
import { queuedButtonEdit } from "./response.js";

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
    // The opponent's tab is the same report, from the other side. Read in
    // turn: a press queued before this one may have turned it already.
    const patchOf = (live: ChessSession): Partial<ChessSession> =>
      action === "opponent"
        ? { side: live.side === "white" ? "black" : "white", view: "report" }
        : { view: action as ChessView };
    if (action === "board" || session.analysis) {
      const drawn = await queuedButtonEdit(
        interaction,
        session.id,
        async () => {
          const live = store.get(session.id);
          if (!live) return null;
          return views.chessView(
            store.update(live.id, patchOf(live)) ?? live,
            config.t
          );
        }
      );
      if (!drawn) await replyEphemeral(interaction, config.t("error.expired"));
      return;
    }

    // Neither analysis tab can render before the engine has run: show the game
    // with the status container in the meantime, then open the requested tab.
    const edit = await queuedButtonEdit(interaction, session.id, async () => {
      const live = store.get(session.id);
      if (!live) return null;
      store.update(live.id, { view: "board" });
      const current = await views.chessView(live, config.t);
      return withNotice(current, config.t("viewer.analysing"));
    });
    if (!edit) {
      await replyEphemeral(interaction, config.t("error.expired"));
      return;
    }
    const patch = patchOf(session);
    // The game stays playable meanwhile: whatever the outcome, its redraw
    // below stops an autoplay started since, after the ply in flight.
    try {
      await analyses.run(session);
    } catch (error) {
      logger.error({ err: error }, "Chess analysis failed from viewer");
      await autoplay.exclusive(session.id, async () => {
        const current = await views.chessView(session, config.t);
        await edit(withNotice(current, config.t(analysisErrorKey(error))));
      });
      return;
    }

    let result: ChessMessage | undefined;
    try {
      await autoplay.exclusive(session.id, async () => {
        // Evicted during the analysis, the session still answers this click;
        // its next one says it expired.
        if (!store.update(session.id, patch)) Object.assign(session, patch);
        result = await views.chessView(session, config.t);
        // A refused edit fails the task: the queue then gives the play button
        // back to any autoplay it stopped.
        await edit(result);
      });
    } catch (error) {
      if (!result) throw error;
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
