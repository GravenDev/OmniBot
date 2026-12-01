import mentionService from "#core/pings/services/mention.service.js";
import { PRIVACY_DELETE_ID } from "#core/privacy/commands/privacy.command.js";
import { modules, unavailableModules } from "#core/runtime.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("core");

export async function deleteMemberData(
  guildId: string,
  userId: string
): Promise<boolean> {
  const deletions = [
    {
      moduleId: "core",
      run: () => mentionService.setMentionable(guildId, userId, true),
    },
    ...[...modules, ...unavailableModules.map(({ module }) => module)].flatMap(
      ({ id, deleteMemberData }) =>
        deleteMemberData
          ? [{ moduleId: id, run: () => deleteMemberData(guildId, userId) }]
          : []
    ),
  ];
  const results = await Promise.allSettled(deletions.map(({ run }) => run()));
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      logger.error(
        { err: result.reason },
        `Member data deletion failed | moduleId = ${deletions[index]!.moduleId} | guildId = ${guildId} | userId = ${userId}`
      );
    }
  });
  const succeeded = results.every((result) => result.status === "fulfilled");
  logger.info(
    `Member data deletion requested | guildId = ${guildId} | userId = ${userId} | handlers = ${deletions.length} | success = ${succeeded}`
  );
  return succeeded;
}

export default declareInteractionHandler({
  customId: PRIVACY_DELETE_ID,
  access: "everyone",
  check: (interaction) => interaction.isButton(),
  async execute(interaction, _args, config) {
    if (!interaction.inGuild()) {
      return;
    }
    await interaction.deferUpdate();
    const deleted = await deleteMemberData(
      interaction.guildId,
      interaction.user.id
    );
    await interaction.editReply({
      content: config.t(deleted ? "privacy.deleted" : "privacy.failed"),
      components: [],
    });
  },
});
