import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import { requestedPlayerOf } from "#modules/chess/ratings.js";
import sites from "#modules/chess/services/sites.service.js";
import watches, {
  fetchErrorKey,
} from "#modules/chess/services/watches.service.js";
import { ownedSession } from "./common.js";

const logger = loggerMaker("chess");

/** The list's green "Regarder" button: same public watch as `/chess watch`. */
export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-watch",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [sessionId, rawIndex], config) {
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session) return;

    const game = session.games[Number(rawIndex)];
    if (
      session.mode !== "view" ||
      !game?.ongoing ||
      !game.url ||
      !interaction.guildId
    ) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const start = await watches.reserve(interaction, config.t);
    if ("refusal" in start) {
      await replyEphemeral(interaction, start.refusal);
      return;
    }

    try {
      // The list stays as it is; the watch itself is published in the channel.
      // A failed defer is thrown as is: the member could not be answered.
      await interaction.deferUpdate();
      await followWatch(interaction, {
        guildId: interaction.guildId,
        url: game.url,
        requestedPlayer: requestedPlayerOf(session, game),
        t: config.t,
      });
    } finally {
      start.release();
    }
  },
});

async function followWatch(
  interaction: ButtonInteraction,
  {
    guildId,
    url,
    requestedPlayer,
    t,
  }: {
    guildId: string;
    url: string;
    requestedPlayer: string | undefined;
    t: TFunction;
  }
): Promise<void> {
  try {
    const snapshot = await sites.gameFromUrl(url);
    if (!snapshot || snapshot.finished) {
      await replyEphemeral(interaction, t("live.noGame"));
      return;
    }
    await watches.start(snapshot, {
      guildId,
      channelId: interaction.channelId,
      ownerId: interaction.user.id,
      requestedPlayer,
      t,
      send: (message) => interaction.followUp(message),
    });
  } catch (error) {
    logger.error({ err: error }, "Chess watch from list failed");
    await replyEphemeral(interaction, t(fetchErrorKey(error, "url")));
  }
}
