import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import configService from "#core/config/services/config.service.js";
import coreModule from "#core/core.module.js";
import { modulesPanel } from "#core/guild-modules/panel.js";
import { declareCommand } from "#lib/module/command.js";

export default declareCommand({
  data: new SlashCommandBuilder()
    .setName("modules")
    .setDescription("Manage server modules")
    .setDescriptionLocalizations({ fr: "Gérer les modules du serveur" })
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts([InteractionContextType.Guild]),

  requiresAdmin: true,

  async execute(interaction) {
    // Admin access is enforced centrally by the command dispatcher via
    // `requiresAdmin` — checked before deferring (a reply needs a fresh
    // interaction).
    const coreConfig = await configService.getConfigForModuleIn(
      coreModule,
      interaction.guildId!
    );

    const defer = await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    await defer.edit({
      components: [await modulesPanel(interaction.guildId!, coreConfig.t)],
      flags: MessageFlags.IsComponentsV2,
    });
  },
});
