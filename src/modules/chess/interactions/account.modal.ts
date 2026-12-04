import type { ModalSubmitInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import accountStore from "#modules/chess/services/account.service.js";
import { isLiveSource } from "#modules/chess/sites/sources.js";
import { accountMessage, editable } from "#modules/chess/views.js";
import {
  ACCOUNT_MODAL_ID,
  ACCOUNT_USERNAME_FIELD_ID,
} from "./account.button.js";

const USERNAME_RE = /^[\w-]{1,32}$/;

export default declareInteractionHandler<ModalSubmitInteraction>({
  customId: ACCOUNT_MODAL_ID,
  access: "everyone",
  check: (interaction): interaction is ModalSubmitInteraction =>
    interaction.isModalSubmit(),
  async execute(interaction, [platform], config) {
    if (!platform || !isLiveSource(platform)) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const username = interaction.fields
      .getTextInputValue(ACCOUNT_USERNAME_FIELD_ID)
      .trim();
    if (!USERNAME_RE.test(username)) {
      await replyEphemeral(interaction, config.t("account.invalidUsername"));
      return;
    }

    await accountStore.link(interaction.user.id, platform, username, false);
    const accounts = await accountStore.getForUser(interaction.user.id);
    const panel = accountMessage(accounts, config.t);
    if (interaction.isFromMessage()) {
      await interaction.deferUpdate();
      await interaction.editReply(editable(panel));
      return;
    }
    await interaction.reply(panel);
  },
});
