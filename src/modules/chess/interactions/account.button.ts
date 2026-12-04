import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
} from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import type { TFunction } from "#lib/text/i18n.js";
import accountStore from "#modules/chess/services/account.service.js";
import { isLiveSource, SITE_NAMES } from "#modules/chess/sites/sources.js";
import type { ChessPlatform } from "#modules/chess/types.js";
import { accountMessage } from "#modules/chess/views.js";
import { editButtonMessage } from "./response.js";

export const ACCOUNT_MODAL_ID = "chess-account-modal";
export const ACCOUNT_USERNAME_FIELD_ID = "username";

function accountModal(platform: ChessPlatform, t: TFunction): ModalBuilder {
  const site = SITE_NAMES[platform];
  return new ModalBuilder()
    .setCustomId(`${ACCOUNT_MODAL_ID}:${platform}`)
    .setTitle(t("account.modalTitle", { platform: site }))
    .addLabelComponents(
      new LabelBuilder({
        label: t("account.modalLabel", { platform: site }),
      }).setTextInputComponent(
        new TextInputBuilder()
          .setCustomId(ACCOUNT_USERNAME_FIELD_ID)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder(t("account.modalPlaceholder", { platform: site }))
          .setMaxLength(32)
          .setRequired(true)
      )
    );
}

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-account",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [action, platform], config) {
    if (!platform || !isLiveSource(platform)) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    if (action === "link") {
      await interaction.showModal(accountModal(platform, config.t));
      return;
    }

    if (action !== "unlink") {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    await accountStore.unlink(interaction.user.id, platform);
    const accounts = await accountStore.getForUser(interaction.user.id);
    await editButtonMessage(interaction, accountMessage(accounts, config.t));
  },
});
