import { GatewayIntentBits } from "discord.js";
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
import { defineModule } from "#lib/module/module.js";
import type { CoreConfig } from "./core.config.js";
import { coreConfigSchema } from "./core.config.js";

export default defineModule({
  id: "core",
  name: "Global Configuration",
  description:
    "The core module of the application, managing core commands and events. It is always loaded.",
  // Never read: the core's commands are registered again on every startup,
  // whatever this says, and the version checks only go through the feature
  // modules. No need to bump it when /config, /modules or /pings change.
  version: "1.1.1",
  intents: [GatewayIntentBits.Guilds],
  config: coreConfigSchema satisfies CoreConfig,
  async onLoad(_, registry) {
    // Register the core module's commands and events in the provided registry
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
  },
  onInstall() {
    throw new Error("Core module cannot be installed or uninstalled.");
  },
  onUninstall() {
    throw new Error("Core module cannot be installed or uninstalled.");
  },
});
