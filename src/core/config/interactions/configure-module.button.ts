import {
  getConfigEntry,
  isScalarType,
  resolveConfigurableModule,
} from "#core/config/config-edit.js";
import configService from "#core/config/services/config.service.js";
import { openChannelRecordsEditor } from "#core/config/values/channel-records-editor.js";
import configHandlers from "#core/config/values/config-handler-registry.js";
import { openScalarListEditor } from "#core/config/values/scalar-list-editor.js";
import { replyWithCoreT } from "#core/core-t.js";
import { ConfigType, isChannelRecordsEntry } from "#lib/module/config.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";

export default declareInteractionHandler({
  customId: "configure-module",
  access: "admin",
  check: (interaction) => interaction.isButton(),
  async execute(interaction, [moduleId, configKey]) {
    const module = resolveConfigurableModule(moduleId);

    if (!module || !configService.isConfigKey(module, configKey)) {
      await replyWithCoreT(interaction, "interaction.configOptionNotFound");
      return;
    }

    const entry = getConfigEntry(module, configKey)!;
    if (isChannelRecordsEntry(entry)) {
      await openChannelRecordsEditor(
        interaction,
        module,
        configKey,
        interaction.message.id
      );
      return;
    }

    const config = await configService.getConfigForModuleIn(
      module,
      interaction.guildId!
    );

    const type = entry.type;
    const isList = Array.isArray(type);
    const baseType: ConfigType = Array.isArray(type) ? type[0] : type;

    // Scalar lists (text/number/boolean) get the dedicated add/remove editor;
    // everything else (scalars + entity lists) is handled by its type handler.
    if (isList && isScalarType(baseType)) {
      await openScalarListEditor(
        interaction,
        module,
        configKey,
        (config.get(configKey) as unknown[] | undefined) ?? [],
        interaction.message.id
      );
      return;
    }

    await configHandlers[baseType]?.replyToEditRequest(
      interaction,
      module,
      config,
      configKey,
      interaction.message.id
    );
  },
});
