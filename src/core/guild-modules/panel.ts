import moduleService from "#core/guild-modules/services/module.service.js";
import { modulesMessage, modulesPageOf } from "#core/messages.js";
import type { TFunction } from "#lib/text/i18n.js";

/**
 * The `/modules` panel of a guild, at a page number or at the page that lists
 * a module id (to stay on it after enabling or disabling that module).
 */
export async function modulesPanel(
  guildId: string,
  t: TFunction,
  at: number | string = 0
) {
  const [modulesState, unavailable] = await Promise.all([
    moduleService.getAllModulesStateIn(guildId),
    moduleService.getUnavailableModulesStateIn(guildId),
  ]);
  const page =
    typeof at === "string" ? modulesPageOf(at, modulesState, unavailable) : at;
  return modulesMessage(modulesState, t, unavailable, page);
}
