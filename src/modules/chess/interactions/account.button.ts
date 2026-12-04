import type { ButtonInteraction } from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import accountStore, {
  type LinkedAccounts,
} from "#modules/chess/services/account.service.js";
import oauthService from "#modules/chess/services/oauth.service.js";
import type { ChessPlatform } from "#modules/chess/types.js";
import { accountMessage } from "#modules/chess/views.js";
import { editButtonMessage } from "./response.js";

function isPlatform(value: string | undefined): value is ChessPlatform {
  return value === "lichess" || value === "chesscom";
}

export function authUrlsFor(
  userId: string,
  accounts: LinkedAccounts,
  locale: string
): Record<ChessPlatform, string | null> {
  return {
    lichess: accounts.lichess
      ? null
      : oauthService.createAuthorizationUrl(userId, "lichess", locale),
    chesscom: accounts.chesscom
      ? null
      : oauthService.createAuthorizationUrl(userId, "chesscom", locale),
  };
}

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-account",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [action, platform], config) {
    if (action === "unlink") {
      if (!isPlatform(platform)) {
        await replyEphemeral(interaction, config.t("error.invalid"));
        return;
      }
      await accountStore.unlink(interaction.user.id, platform);
    } else if (action !== "refresh") {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const accounts = await accountStore.getForUser(interaction.user.id);
    const urls = authUrlsFor(interaction.user.id, accounts, config.locale);
    await editButtonMessage(
      interaction,
      accountMessage(accounts, config.t, urls)
    );
  },
});
