import {
  type Client,
  GatewayIntentBits,
  type Guild,
  type Partials,
} from "discord.js";
import type { TFunction } from "#lib/text/i18n.js";
import type { ConfigSchema } from "./config.js";
import { DeclarationType, type Declared } from "./declared.js";
import { Registry } from "./registry.js";
import type { ScheduledTask } from "./task.js";
import type { Version } from "./version.js";

export interface ModuleDeclaration<ConfigType extends ConfigSchema = {}> {
  /**
   * Unique identifier for the module.
   */
  id: string;

  /**
   * Name of the module.
   */
  name: string;

  /**
   * Description of the module.
   */
  description: string;

  /**
   * Version of the module.
   */
  version: Version;

  /**
   * Optional author of the module.
   */
  author?: string;

  /**
   * Intents that the module requires.
   */
  intents?: GatewayIntentBits[];

  partials?: Partials[];

  /**
   * Configuration schema for the module.
   */
  config?: ConfigType;

  retiredCommands?: string[];

  /**
   * When true, the module is only loaded in development mode (see {@link isDevMode}).
   */
  devOnly?: boolean;

  /**
   * Called when the module is initialized at startup. May be async; a
   * throwing onLoad skips the module but never aborts the boot.
   *
   * @param client The Discord client instance.
   */
  onLoad?: (client: Client, registry: Registry) => void | Promise<void>;

  /**
   * Called when the module is installed in a guild, before its commands are
   * registered. May be async, and is awaited: a throwing or rejecting
   * onInstall cancels the install: the core neither registers the commands
   * nor enables the module. What the hook itself wrote before failing stays,
   * so keep its writes atomic (one transaction) or safe to repeat.
   *
   * @param client The Discord client instance.
   * @param guild The guild where the module is being installed.
   */
  onInstall?: (
    client: Client,
    guild: Guild,
    registry: Registry
  ) => void | Promise<void>;

  /**
   * Called when the module is uninstalled from a guild, before its commands
   * are removed. May be async, and is awaited: a throwing or rejecting
   * onUninstall cancels the uninstall, so the module stays enabled.
   *
   * @param client The Discord client instance.
   * @param guild The guild from which the module is being uninstalled.
   */
  onUninstall?: (
    client: Client,
    guild: Guild,
    registry: Registry
  ) => void | Promise<void>;

  /**
   * Tasks that keep stored data within its retention period, such as purges.
   * Unlike tasks registered from `onLoad`, they are scheduled for every
   * discovered module, even one skipped for a missing privileged intent or
   * whose `onLoad` failed.
   */
  maintenanceTasks?: () => ScheduledTask[];
  deleteMemberData?: (guildId: string, userId: string) => Promise<void>;

  /**
   * What disabling the module would delete on the guild, for a module whose
   * `onUninstall` deletes data an administrator cannot restore. `/modules`
   * then asks for confirmation with this text before disabling it; null when
   * nothing would be lost.
   *
   * @param guildId The guild where the module is about to be disabled.
   * @param t The module's translator, in the guild's locale.
   */
  uninstallWarning?: (guildId: string, t: TFunction) => Promise<string | null>;
}

/**
 * Represents a module in the system.
 * A module is a self-contained unit of functionality that can be installed and uninstalled in a guild.
 */
export interface Module<
  ConfigType extends ConfigSchema = {},
> extends ModuleDeclaration<ConfigType> {
  /**
   * Registry for commands and other declarations made by the module.
   */
  registry: Registry;

  /**
   * Configuration schema for the module.
   */
  config: ConfigType;
}

/**
 * Defines a module with the required properties and methods.
 * @param module The module definition to declare.
 */
export function defineModule<ConfigType extends ConfigSchema>(
  module: ModuleDeclaration<ConfigType>
): Declared<Module<ConfigType>> {
  return {
    type: DeclarationType.Module,
    registry: new Registry(),
    ...module,
    config: module.config ?? ({} as ConfigType),
  };
}
