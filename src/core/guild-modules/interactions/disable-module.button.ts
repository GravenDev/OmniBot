import { MessageFlags } from "discord.js";
import { getCoreT } from "#core/core-t.js";
import { clickedModule } from "#core/guild-modules/clicked-module.js";
import {
  disableAndRefresh,
  uninstallWarningOf,
} from "#core/guild-modules/disable-module.js";
import { disableConfirmationMessage } from "#core/guild-modules/messages.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";

export default declareInteractionHandler({
  customId: "disable-module",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  async execute(interaction, [moduleId]) {
    const coreT = await getCoreT(interaction.guildId!);
    const module = await clickedModule(interaction, moduleId, coreT);
    if (!module) {
      return;
    }

    // A module that would delete data asks first: the panel gives way to the
    // warning, in the same ephemeral message.
    const warning = await uninstallWarningOf(
      module,
      interaction.guildId!,
      coreT
    );
    if (warning !== null) {
      const moduleName = coreT("modules." + module.id + ".name", {
        defaultValue: module.name,
      });
      await interaction.update({
        components: [
          disableConfirmationMessage(module.id, moduleName, warning, coreT),
        ],
        flags: MessageFlags.IsComponentsV2,
      });
      return;
    }

    await disableAndRefresh(interaction, module, coreT);
  },
});
