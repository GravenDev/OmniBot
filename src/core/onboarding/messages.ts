import { ContainerBuilder } from "discord.js";
import { Colors } from "#lib/discord/colors.js";
import type { TFunction } from "#lib/text/i18n.js";

/**
 * Welcome panel sent on `guildCreate` (system channel, or DM to the owner as
 * a fallback). Deliberately generic: it never details a restored state.
 */
export const guildWelcomeMessage = (t: TFunction): ContainerBuilder[] => {
  const container = new ContainerBuilder().setAccentColor(Colors.Turquoise);
  container.addTextDisplayComponents(
    (text) => text.setContent(t("guild.welcome.title")),
    (text) => text.setContent(t("guild.welcome.body")),
    (text) => text.setContent(t("guild.welcome.hint"))
  );
  return [container];
};
