import configCommand from "#core/config/commands/config.command.js";
import configPageButton from "#core/config/interactions/config-page.button.js";
import configureModuleButton from "#core/config/interactions/configure-module.button.js";
import {
  resetConfigButton,
  resetConfigSelect,
} from "#core/config/interactions/reset-config.js";
import toggleOptionButton from "#core/config/interactions/toggle-option.button.js";
import { registerChannelRecordsEditorHandlers } from "#core/config/values/channel-records-editor.js";
import configTypeHandlers from "#core/config/values/config-handler-registry.js";
import { registerScalarListEditorHandlers } from "#core/config/values/scalar-list-editor.js";
import commandListener from "#core/dispatch/listeners/interaction-create.listener.js";
import moduleCommand from "#core/guild-modules/commands/module.command.js";
import {
  disableModuleCancelButton,
  disableModuleConfirmButton,
} from "#core/guild-modules/interactions/disable-module-confirm.button.js";
import disableModuleButton from "#core/guild-modules/interactions/disable-module.button.js";
import enableModuleButton from "#core/guild-modules/interactions/enable-module.button.js";
import modulesPageButton from "#core/guild-modules/interactions/modules-page.button.js";
import guildCreateListener from "#core/onboarding/listeners/guild-create.listener.js";
import pingsCommand from "#core/pings/commands/pings.command.js";
import privacyCommand from "#core/privacy/commands/privacy.command.js";
import privacyDeleteButton from "#core/privacy/interactions/privacy-delete.button.js";
import type { Registry } from "#lib/module/registry.js";

/**
 * Registers what the core declares (commands, buttons, listeners, the /config
 * editors) in its registry, once the client is ready. Kept apart from
 * `core.module.ts`, which these files import for the core's id and settings.
 */
export async function registerCoreDeclarations(
  registry: Registry
): Promise<void> {
  registry.register(moduleCommand);
  registry.register(configCommand);
  registry.register(pingsCommand);
  registry.register(privacyCommand);
  registry.register(privacyDeleteButton);

  registry.register(commandListener);
  registry.register(guildCreateListener);

  registry.register(enableModuleButton);
  registry.register(disableModuleButton);
  registry.register(disableModuleConfirmButton);
  registry.register(disableModuleCancelButton);
  registry.register(modulesPageButton);

  registry.register(configureModuleButton);
  registry.register(toggleOptionButton);
  registry.register(configPageButton);

  registry.register(resetConfigButton);
  registry.register(resetConfigSelect);

  // Awaited, so that an editor failing to register fails the core's load
  // (and the boot) instead of leaving its interactions unanswered.
  for (const handler of Object.values(configTypeHandlers)) {
    await handler?.registerEditionInteractionHandlers(registry);
  }

  registerScalarListEditorHandlers(registry);
  registerChannelRecordsEditorHandlers(registry);
}
