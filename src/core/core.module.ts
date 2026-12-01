import { GatewayIntentBits } from "discord.js";
import { defineModule } from "#lib/module/module.js";
import configCommand from "./commands/config.command.js";
import moduleCommand from "./commands/module.command.js";
import pingsCommand from "./commands/pings.command.js";
import privacyCommand from "./commands/privacy.command.js";
import { registerChannelRecordsEditorHandlers } from "./config/channel-records-editor.js";
import configTypeHandlers from "./config/config-handler-registry.js";
import { registerScalarListEditorHandlers } from "./config/scalar-list-editor.js";
import type { CoreConfig } from "./core.config.js";
import { coreConfigSchema } from "./core.config.js";
import configPageButton from "./interactions/config-page.button.js";
import configureModuleButton from "./interactions/configure-module.button.js";
import {
  disableModuleCancelButton,
  disableModuleConfirmButton,
} from "./interactions/disable-module-confirm.button.js";
import disableModuleButton from "./interactions/disable-module.button.js";
import enableModuleButton from "./interactions/enable-module.button.js";
import modulesPageButton from "./interactions/modules-page.button.js";
import privacyDeleteButton from "./interactions/privacy-delete.button.js";
import {
  resetConfigButton,
  resetConfigSelect,
} from "./interactions/reset-config.js";
import toggleOptionButton from "./interactions/toggle-option.button.js";
import guildCreateListener from "./listeners/guild-create.listener.js";
import commandListener from "./listeners/interaction-create.listener.js";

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
