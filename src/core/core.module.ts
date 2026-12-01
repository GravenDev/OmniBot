import { GatewayIntentBits } from "discord.js";
import { defineModule } from "#lib/module/module.js";
import type { CoreConfig } from "./core.config.js";
import { coreConfigSchema } from "./core.config.js";

/**
 * The core seen as a module: its id, its settings and its intents. What it
 * declares (commands, buttons, listeners) is registered by
 * `registerCoreDeclarations` instead of an onLoad, so that the core files
 * which read this module never import themselves back through it.
 */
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
  onInstall() {
    throw new Error("Core module cannot be installed or uninstalled.");
  },
  onUninstall() {
    throw new Error("Core module cannot be installed or uninstalled.");
  },
});
