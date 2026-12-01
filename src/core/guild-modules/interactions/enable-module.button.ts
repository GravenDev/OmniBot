import { MessageFlags } from "discord.js";
import { getCoreT } from "#core/core-t.js";
import { errorMessageKey } from "#core/error-message.js";
import { clickedModule } from "#core/guild-modules/clicked-module.js";
import { installModule } from "#core/guild-modules/module-installer.js";
import { modulesPanel } from "#core/guild-modules/panel.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("core");

export default declareInteractionHandler({
  customId: "enable-module",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  async execute(interaction, [moduleId]) {
    const coreT = await getCoreT(interaction.guildId!);
    const module = await clickedModule(interaction, moduleId, coreT);
    if (!module) {
      return;
    }

    const defer = await interaction.deferUpdate();

    try {
      await installModule(module, interaction.guild!);
    } catch (err) {
      logger.warn(
        { err },
        `Module enable failed | module = ${module.id} | guildId = ${interaction.guildId} | userId = ${interaction.user.id}`
      );
      await interaction.followUp({
        content: coreT(errorMessageKey(err, "interaction.failedEnable")),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await defer.edit({
      components: [await modulesPanel(interaction.guildId!, coreT, module.id)],
      flags: MessageFlags.IsComponentsV2,
    });
  },
});
