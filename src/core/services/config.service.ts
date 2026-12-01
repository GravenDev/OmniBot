import type { JsonValue } from "@prisma/client/runtime/client";
import coreModule from "#core/core.module.js";
import { client, modules } from "#core/runtime.js";
import {
  ConfigProvider,
  ConfigType,
  isChannelRecordsEntry,
  type ConfigData,
  type ConfigSchema,
} from "#lib/module/config.js";
import type { Module } from "#lib/module/module.js";
import { declareService } from "#lib/module/service.js";
import database from "#lib/runtime/database.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import { LogThrottle } from "#lib/runtime/log-throttle.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("config");
const unavailableWarnings = new LogThrottle();

const configCache = new Map<string, Record<string, ConfigData<ConfigSchema>>>();
const pendingLoads = new Map<
  string,
  Promise<Record<string, ConfigData<ConfigSchema>>>
>();
// Config writes of a guild run one at a time.
const writes = new KeyedQueue();

class ConfigService {
  /**
   * Resolve the locale for a guild. Falls back to "en" when the value is
   * missing or invalid. Reads directly from the raw cache / database entry
   * to avoid the circular dependency that would arise from going through
   * getConfigForModuleIn for core.
   */
  async getLocaleForGuild(guildId: string): Promise<string> {
    const config = await this.getOrCreate(guildId);
    const coreData = config["core"] as Record<string, unknown> | undefined;
    const locale = coreData?.["locale"];
    return typeof locale === "string" && locale.length > 0 ? locale : "en";
  }

  async getConfigForModuleIn<ConfigType extends ConfigSchema>(
    module: Module<ConfigType>,
    guildId: string
  ): Promise<ConfigProvider<ConfigType>> {
    const [locale, config] = await Promise.all([
      this.getLocaleForGuild(guildId),
      this.getOrCreate(guildId),
    ]);
    const configData = config[module.id];

    // Deserialize the config data before creating the provider
    const deserializedConfig = await this.deserializeConfigData(
      module,
      configData as ConfigData<ConfigType>,
      guildId
    );

    return new ConfigProvider(module, deserializedConfig, locale);
  }

  async updateConfigForModuleIn<ConfigType extends ConfigSchema>(
    module: Module<ConfigType>,
    guildId: string,
    newConfig: Partial<ConfigData<ConfigType>>
  ): Promise<ConfigProvider<ConfigType>> {
    return this.writeModuleConfig(module, guildId, (moduleConfig) => {
      if (!moduleConfig) {
        throw new Error(
          `Unable to find configuration for module ${module.id} in guild ${guildId}`
        );
      }
      return { ...moduleConfig, ...newConfig };
    });
  }

  async resetConfigForModuleIn<ConfigType extends ConfigSchema>(
    module: Module<ConfigType>,
    guildId: string
  ): Promise<ConfigProvider<ConfigType>> {
    return this.writeModuleConfig(module, guildId, () =>
      this.blankConfigForModule(module)
    );
  }

  /**
   * Clears the stored value of specific fields, so each falls back to its
   * schema default on the next read. Unlike setting a value to `null` (an
   * explicit "empty"), this removes the key entirely. Fields without a stored
   * value are left untouched.
   */
  async resetFieldsForModuleIn<ConfigType extends ConfigSchema>(
    module: Module<ConfigType>,
    guildId: string,
    keys: string[]
  ): Promise<ConfigProvider<ConfigType>> {
    return this.writeModuleConfig(module, guildId, (moduleConfig) => {
      const updated: Record<string, unknown> = { ...moduleConfig };
      for (const key of keys) {
        delete updated[key];
      }
      return updated as ConfigData<ConfigType>;
    });
  }

  /**
   * Read-modify-write of one module's slice of the guild blob. Writes to the
   * same guild are chained: each one reads the result of the previous, so two
   * concurrent saves cannot overwrite each other with a stale snapshot.
   */
  private writeModuleConfig<ConfigType extends ConfigSchema>(
    module: Module<ConfigType>,
    guildId: string,
    transform: (
      moduleConfig: ConfigData<ConfigType> | undefined
    ) => ConfigData<ConfigType>
  ): Promise<ConfigProvider<ConfigType>> {
    const write = async () => {
      const [locale, currentConfig] = await Promise.all([
        this.getLocaleForGuild(guildId),
        this.getOrCreate(guildId),
      ]);
      const updatedModuleConfig = transform(
        currentConfig[module.id] as ConfigData<ConfigType> | undefined
      );
      const updatedConfig = {
        ...currentConfig,
        [module.id]: updatedModuleConfig,
      };

      await database.guildConfiguration.upsert({
        where: { guildId },
        create: { guildId, data: updatedConfig },
        update: { data: updatedConfig },
      });
      configCache.set(guildId, updatedConfig);
      logger.info(
        `Module config saved | module = ${module.id} | guildId = ${guildId}`
      );

      return { locale, updatedModuleConfig };
    };

    return writes
      .run(guildId, write)
      .then(async ({ locale, updatedModuleConfig }) => {
        const deserializedConfig = await this.deserializeConfigData(
          module,
          updatedModuleConfig,
          guildId
        );
        return new ConfigProvider(module, deserializedConfig, locale);
      });
  }

  async getFullConfigForGuild(
    guildId: string
  ): Promise<Record<string, ConfigData<ConfigSchema>>> {
    return this.getOrCreate(guildId);
  }

  async clearCacheForGuild(guildId: string): Promise<void> {
    configCache.delete(guildId);
  }

  private async getOrCreate(guildId: string) {
    if (configCache.has(guildId)) {
      return configCache.get(guildId)!;
    }

    let pending = pendingLoads.get(guildId);
    if (!pending) {
      pending = this.load(guildId).finally(() => pendingLoads.delete(guildId));
      pendingLoads.set(guildId, pending);
    }
    return pending;
  }

  private async load(guildId: string) {
    const config = await database.guildConfiguration.findUnique({
      where: { guildId },
    });

    if (!config) {
      return this.createConfiguration(guildId);
    }

    const validatedConfig = this.validateConfig(config.data);
    configCache.set(guildId, validatedConfig);
    return validatedConfig;
  }

  private validateConfig(
    config: JsonValue
  ): Record<string, ConfigData<ConfigSchema>> {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Invalid configuration format");
    }

    const validatedConfig: Record<string, ConfigData<ConfigSchema>> = {
      ...(config as Record<string, ConfigData<ConfigSchema>>),
    };

    // Validate each module's configuration
    for (const module of [...modules, coreModule]) {
      const moduleConfig = (config as Record<string, any>)[module.id];

      if (moduleConfig) {
        validatedConfig[module.id] = { ...moduleConfig };
      } else {
        // No stored config for this module yet — start from a blank slate;
        // defaults are filled in lazily at read time.
        validatedConfig[module.id] = this.blankConfigForModule(module);
      }
    }

    return validatedConfig;
  }

  private async createConfiguration(
    guildId: string
  ): Promise<Record<string, ConfigData<ConfigSchema>>> {
    const config: Record<string, ConfigData<ConfigSchema>> = {};

    // Start every module with a blank stored config; defaults are resolved
    // lazily at read time rather than baked in here.
    for (const module of [...modules, coreModule]) {
      config[module.id] = this.blankConfigForModule(module);
    }

    // Save to database
    const stored = await database.guildConfiguration.upsert({
      where: { guildId },
      create: { guildId, data: config },
      update: {},
    });

    logger.info(`Guild configuration created | guildId = ${guildId}`);

    // Cache the configuration
    const validatedConfig = this.validateConfig(stored.data);
    configCache.set(guildId, validatedConfig);

    return validatedConfig;
  }

  /**
   * The initial stored config for a module: empty.
   *
   * Defaults are deliberately NOT persisted — {@link ConfigProvider.get}
   * resolves them lazily at read time, so an unconfigured value tracks the
   * guild locale. Persisting a default would freeze its value (and its
   * language) at creation time, and would make it indistinguishable from a
   * value the admin set explicitly.
   */
  private blankConfigForModule<ConfigType extends ConfigSchema>(
    _module: Module<ConfigType>
  ): ConfigData<ConfigType> {
    return {} as ConfigData<ConfigType>;
  }

  private async deserializeConfigData<ConfigType extends ConfigSchema>(
    module: Module<ConfigType>,
    configData: ConfigData<ConfigType>,
    guildId: string
  ): Promise<ConfigData<ConfigType>> {
    if (!module.config) {
      return configData;
    }

    const deserializedConfig: any = { ...configData };
    const guild = await client.guilds.fetch(guildId);

    for (const [key, configEntry] of Object.entries(module.config)) {
      if (isChannelRecordsEntry(configEntry)) {
        try {
          deserializedConfig[key] = await configEntry.source.list(guildId);
        } catch (error) {
          logger.warn(
            { err: error },
            `Failed to load channel records | module = ${module.id} | key = ${key} | guildId = ${guildId}`
          );
          delete deserializedConfig[key];
        }
        continue;
      }

      const value = configData[key as keyof ConfigData<ConfigType>];

      if (value === null || value === undefined) {
        continue;
      }

      // Handle array types (lists)
      if (Array.isArray(configEntry.type)) {
        const listType = configEntry.type[0];
        if (Array.isArray(value)) {
          const items = await Promise.all(
            value.map(
              async (item) => await this.deserializeValue(item, listType, guild)
            )
          );
          // Drop entities that vanished since (deleted channel/role/user): a
          // null item would crash consumers (e.g. `channel.id`).
          deserializedConfig[key] = items.filter((item) => item !== null);
        }
      } else {
        // Handle single types
        deserializedConfig[key] = await this.deserializeValue(
          value,
          configEntry.type,
          guild
        );
      }
    }

    return deserializedConfig as ConfigData<ConfigType>;
  }

  private async deserializeValue(
    value: any,
    type: ConfigType,
    guild: any
  ): Promise<any> {
    if (value === null || value === undefined) {
      return value;
    }

    try {
      switch (type) {
        case ConfigType.USER:
          if (typeof value === "string") {
            // Extract ID from mention format or use direct ID
            const userMatch = value.match(/^<@!?(\d+)>$/);
            const userId = userMatch ? userMatch[1] : value;
            return await client.users.fetch(userId!);
          }
          return value;

        case ConfigType.ROLE:
          if (typeof value === "string") {
            // Extract ID from mention format or use direct ID
            const roleMatch = value.match(/^<@&(\d+)>$/);
            const roleId = roleMatch ? roleMatch[1] : value;
            return await guild.roles.fetch(roleId);
          }
          return value;

        case ConfigType.CHANNEL:
        case ConfigType.CATEGORY:
          if (typeof value === "string") {
            // Extract ID from mention format or use direct ID
            const channelMatch = value.match(/^<#(\d+)>$/);
            const channelId = channelMatch ? channelMatch[1] : value;
            return await guild.channels.fetch(channelId);
          }
          return value;

        case ConfigType.STRING:
        case ConfigType.NUMBER:
        case ConfigType.BOOLEAN:
        default:
          // These types don't need deserialization
          return value;
      }
    } catch (error) {
      // The referenced entity is gone (deleted channel/role/…) or Discord
      // refused the fetch: report null and let the caller drop it.
      logger[unavailableWarnings.level(`${guild?.id}:${type}:${value}`)](
        { err: error },
        `Configured entity unavailable, dropped | type = ${type} | id = ${value} | guildId = ${guild?.id}`
      );
      return null;
    }
  }

  isConfigKey(
    module: Module,
    key: string | undefined
  ): key is keyof typeof module.config {
    return module.config ? (key ?? "") in module.config : false;
  }
}

export default declareService(new ConfigService());
