import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import type { TFunction } from "#lib/text/i18n.js";
import animations from "#modules/chess/services/animations.service.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import store from "#modules/chess/services/session.service.js";
import views from "#modules/chess/services/views.service.js";
import type { ChessView } from "#modules/chess/types.js";
import { type ChessMessage, movePly } from "#modules/chess/views.js";
import { ownedSession } from "./common.js";
import { earlyButtonEdit, queuedButtonEdit } from "./response.js";

/**
 * Discord accepts the interaction's token for 15 minutes; the minute left
 * covers a slow last edit. Pressing ▶ again plays on with a new token.
 */
const AUTOPLAY_WINDOW_MS = 14 * 60 * 1000;

type Edit = (message: ChessMessage) => Promise<void>;

/** Moves the session one ply on and redraws; false once the game is over. */
async function advance(
  sessionId: string,
  edit: Edit,
  t: TFunction,
  current: () => boolean
): Promise<boolean> {
  // Expired or evicted, the session has no board left to play; turned into
  // the report, it has no board on screen.
  const session = store.get(sessionId);
  if (!session?.parsed || session.view === "report") return false;
  const total = session.parsed.steps.length;
  const ply = movePly(total, session.ply, "next");
  const more = ply < total;
  const message = await views.chessView({ ...session, ply }, t, true, {
    playing: more,
  });
  // Stopped while drawing: the button that stopped it shows its own view.
  if (!current()) return false;
  store.update(sessionId, { ply });
  await edit(message);
  return more;
}

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-autoplay",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [sessionId, action], config) {
    if (action !== "play" && action !== "pause") {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    // Any autoplay of this board has stopped here, ⏸ included.
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session) return;
    if (!session.parsed) {
      await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }
    // Only the board tabs have a ply to move; the report has no ▶.
    if (session.view === "report") {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    // An animation being made, or on screen, is not played: each move would
    // encode a new one. The busy view greys ▶ out; this covers a late press.
    if (animations.isMaking(session.id) || session.animated) {
      await interaction.deferUpdate();
      return;
    }

    const total = session.parsed.steps.length;
    if (action === "pause" || total === 0) {
      await queuedButtonEdit(interaction, session.id, () =>
        views.chessView(session, config.t)
      );
      return;
    }

    // Registered before any wait: a button pressed while the press is being
    // acknowledged stops this run instead of being overtaken by it.
    const acknowledged = earlyButtonEdit(interaction);
    const edit: Edit = async (message) => (await acknowledged)(message);
    // The tab it plays on. Its message goes back to it when the run stops,
    // even when a result opened meanwhile was posted apart.
    let tab: ChessView = session.view;
    await autoplay.start(
      {
        memberId: interaction.user.id,
        guildId: interaction.guildId,
        sessionId: session.id,
        deadline: interaction.createdTimestamp + AUTOPLAY_WINDOW_MS,
        advance: (current) => advance(session.id, edit, config.t, current),
        async settle() {
          const latest = store.get(session.id);
          if (latest) {
            await edit(
              await views.chessView({ ...latest, view: tab }, config.t)
            );
          }
        },
      },
      async () => {
        // Unacknowledged, the press changes nothing.
        await acknowledged;
        // Read in turn: a press queued before this one may have changed it.
        const live = store.get(session.id);
        if (!live) {
          await replyEphemeral(interaction, config.t("error.expired"));
          return false;
        }
        // Turned into the report, or nothing to play: the board says so.
        const plies = live.parsed?.steps.length ?? 0;
        // The animation may have landed while the press was acknowledged.
        if (live.view === "report" || plies === 0 || live.animated) {
          return false;
        }
        tab = live.view;
        // Played to the end, the game plays again from the start.
        if (live.ply >= plies) store.update(live.id, { ply: 0 });
        await edit(
          await views.chessView(live, config.t, true, { playing: true })
        );
        return true;
      }
    );
  },
});
