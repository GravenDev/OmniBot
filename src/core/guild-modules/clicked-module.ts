import { MessageFlags, type ButtonInteraction } from "discord.js";
import { modules } from "#core/runtime.js";
import type { Module } from "#lib/module/module.js";
import type { TFunction } from "#lib/text/i18n.js";

/**
 * The module a `/modules` button names, or null once the admin is told the
 * button names none or a module the bot no longer has.
 */
export async function clickedModule(
  interaction: ButtonInteraction,
  moduleId: string | undefined,
  coreT: TFunction
): Promise<Module | null> {
  const module = moduleId && modules.find((mod) => mod.id === moduleId);
  if (!module) {
    await interaction.reply({
      content: coreT(
        moduleId ? "interaction.moduleNotFound" : "interaction.unavailable"
      ),
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }
  return module;
}
