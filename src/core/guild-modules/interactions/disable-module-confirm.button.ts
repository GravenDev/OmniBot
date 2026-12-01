import { MessageFlags } from "discord.js";
import { getCoreT } from "#core/core-t.js";
import { clickedModule } from "#core/guild-modules/clicked-module.js";
import { disableAndRefresh } from "#core/guild-modules/disable-module.js";
import { modulesPanel } from "#core/guild-modules/panel.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";

/** Disables the module once the administrator confirmed its warning. */
export const disableModuleConfirmButton = declareInteractionHandler({
  customId: "disable-module-confirm",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  async execute(interaction, [moduleId]) {
    const coreT = await getCoreT(interaction.guildId!);
    const module = await clickedModule(interaction, moduleId, coreT);
    if (module) {
      await disableAndRefresh(interaction, module, coreT);
    }
  },
});

/** Back to the `/modules` panel, the module still enabled. */
export const disableModuleCancelButton = declareInteractionHandler({
  customId: "disable-module-cancel",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  async execute(interaction, [moduleId]) {
    const coreT = await getCoreT(interaction.guildId!);
    await interaction.update({
      components: [
        await modulesPanel(interaction.guildId!, coreT, moduleId ?? 0),
      ],
      flags: MessageFlags.IsComponentsV2,
    });
  },
});
