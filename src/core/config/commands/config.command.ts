import {
  ContainerBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { configurationMessage } from "#core/config/messages.js";
import configService from "#core/config/services/config.service.js";
import coreModule from "#core/core.module.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import { modules } from "#core/runtime.js";
import { Colors } from "#lib/discord/colors.js";
import { declareCommand } from "#lib/module/command.js";

export default declareCommand({
  data: new SlashCommandBuilder()
    .setName("config")
    .setDescription("Configure the modules of the bot")
    .setDescriptionLocalizations({ fr: "Configurer les modules du bot" })
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts([InteractionContextType.Guild])
    .addStringOption((option) =>
      option
        .setName("module")
        .setDescription("The module to configure")
        .setDescriptionLocalizations({ fr: "Le module à configurer" })
        .setRequired(true)
        .setAutocomplete(true)
    ),

  requiresAdmin: true,

  async execute(interaction) {
    // Admin access is enforced centrally by the command dispatcher via
    // `requiresAdmin` (defense in depth: `setDefaultMemberPermissions` above).
    const coreConfig = await configService.getConfigForModuleIn(
      coreModule,
      interaction.guildId!
    );

    const moduleId = interaction.options.getString("module", true);
    const module = [...modules, coreModule].find((m) => m.id === moduleId);

    if (!module) {
      await interaction.reply({
        components: [
          new ContainerBuilder()
            .setAccentColor(Colors.Red)
            .addTextDisplayComponents((text) =>
              text.setContent(coreConfig.t("config.noModule", { moduleId }))
            ),
        ],
        flags: MessageFlags.IsComponentsV2,
      });
      return;
    }

    const configProvider = await configService.getConfigForModuleIn(
      module,
      interaction.guildId!
    );

    const components = await configurationMessage(module, configProvider);

    // Public on purpose: a server-wide setting change should be visible to all.
    await interaction.reply({
      components,
      flags: MessageFlags.IsComponentsV2,
    });
  },
  async complete(interaction) {
    const [modules, coreConfig] = await Promise.all([
      moduleService.getAllModulesStateIn(interaction.guildId!),
      configService.getConfigForModuleIn(coreModule, interaction.guildId!),
    ]);

    const t = coreConfig.t;
    const moduleEntries = modules
      .filter((m) => m.enabled)
      .map((m) => ({
        name: t("modules." + m.module.id + ".name", {
          defaultValue: m.module.name,
        }),
        value: m.module.id,
      }));

    const focused = interaction.options.getFocused().toLowerCase();
    await interaction.respond(
      [
        ...moduleEntries,
        {
          name: t("modules." + coreModule.id + ".name", {
            defaultValue: coreModule.name,
          }),
          value: coreModule.id,
        },
      ]
        .filter(
          (entry) =>
            entry.name.toLowerCase().includes(focused) ||
            entry.value.toLowerCase().includes(focused)
        )
        .slice(0, 25)
    );
  },
});
