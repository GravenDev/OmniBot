import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import store from "#modules/chess/services/session.service.js";
import { listMessage } from "#modules/chess/views.js";
import { ownedSession } from "./common.js";
import { editButtonMessage } from "./response.js";

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-list",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [sessionId, target], config) {
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session) return;

    const page = Number(target);
    if (!Number.isInteger(page) || page < 1) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const updated = store.update(session.id, { page }) ?? { ...session, page };
    await editButtonMessage(
      interaction,
      listMessage(updated, config.t, config.locale)
    );
  },
});
