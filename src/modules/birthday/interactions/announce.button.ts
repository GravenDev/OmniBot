import type { ButtonInteraction } from "discord.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { BirthdayConfigSchema } from "#modules/birthday/birthday.config.js";
import {
  ANNOUNCE_BUTTON_ID,
  ownBirthdaySheet,
  sheetNotice,
} from "#modules/birthday/own-birthday.js";
import birthdayService from "#modules/birthday/services/birthday.service.js";
import roleService from "#modules/birthday/services/role.service.js";
import twinsService from "#modules/birthday/services/twins.service.js";

const logger = loggerMaker("birthday");

/**
 * Announces, or stops announcing, the birthday of the member who pressed the
 * button: always their own, whoever's reply it is on.
 */
export default declareInteractionHandler<
  ButtonInteraction,
  BirthdayConfigSchema
>({
  customId: ANNOUNCE_BUTTON_ID,
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [state, title], config) {
    if (!interaction.inGuild() || (state !== "on" && state !== "off")) {
      return;
    }
    await interaction.deferUpdate();
    const { guildId } = interaction;
    const userId = interaction.user.id;
    const entries = await birthdayService.list(guildId);
    const own = entries.find((entry) => entry.userId === userId);
    if (!own) {
      // A reply sent before the sheets had content: an edit to components
      // must clear it, or Discord refuses it.
      await interaction.editReply({
        content: "",
        ...sheetNotice(config.t("show.none")),
        allowedMentions: NO_MENTIONS,
      });
      return;
    }

    const entry = { ...own, announce: state === "on" };
    if (entry.announce !== own.announce) {
      await birthdayService.set(guildId, entry);
      logger.info(
        `Birthday announcement ${state} | guildId = ${guildId} | userId = ${userId}`
      );
      if (!entry.announce) {
        await roleService.drop(config, guildId, userId);
      }
    }
    await interaction.editReply({
      content: "",
      ...ownBirthdaySheet(
        config,
        entry,
        await twinsService.of(
          interaction,
          entry,
          entries.map((other) => (other.userId === userId ? entry : other))
        ),
        title === "set" ? "set" : "show"
      ),
      allowedMentions: NO_MENTIONS,
    });
  },
});
