import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import { declareCommand } from "#lib/module/command.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { BirthdayConfigSchema } from "#modules/birthday/birthday.config.js";
import birthdayService from "#modules/birthday/services/birthday.service.js";
import roleService from "#modules/birthday/services/role.service.js";

const logger = loggerMaker("birthday");

// Deliberately no way to set someone else's birthday: only its member can
// consent to it being stored.
export default declareCommand<BirthdayConfigSchema>({
  data: new SlashCommandBuilder()
    .setName("birthday-admin")
    .setDescription("Birthday admin commands")
    .setDescriptionLocalizations({ fr: "Administration des anniversaires" })
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts([InteractionContextType.Guild])
    .addSubcommand((sub) =>
      sub
        .setName("remove")
        .setDescription("Delete a member's birthday")
        .setDescriptionLocalizations({
          fr: "Supprimer l'anniversaire d'un membre",
        })
        .addUserOption((option) =>
          option
            .setName("member")
            .setDescription("Member whose birthday to delete")
            .setDescriptionLocalizations({
              fr: "Membre dont supprimer l'anniversaire",
            })
            .setRequired(true)
        )
    ),
  requiresAdmin: true,

  async execute(interaction, config) {
    if (!interaction.inGuild()) {
      return;
    }

    const member = interaction.options.getUser("member", true);
    const removed = await birthdayService.remove(
      interaction.guildId,
      member.id
    );
    if (removed) {
      logger.info(
        `Birthday removed | guildId = ${interaction.guildId} | userId = ${member.id} | by = ${interaction.user.id}`
      );
      await roleService.drop(config, interaction.guildId, member.id);
    }
    await interaction.reply({
      content: config.t(removed ? "admin.remove.done" : "admin.remove.none", {
        user: `<@${member.id}>`,
      }),
      flags: MessageFlags.Ephemeral,
      allowedMentions: NO_MENTIONS,
    });
  },
});
