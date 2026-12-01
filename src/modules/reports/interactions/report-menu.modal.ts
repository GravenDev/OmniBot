import {
  MessageFlags,
  RESTJSONErrorCodes,
  type ModalSubmitInteraction,
} from "discord.js";
import { isApiError } from "#lib/discord/errors.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { REPORT_MODAL_ID } from "#modules/reports/commands/report-message.command.js";
import { canPost, ineligibility } from "#modules/reports/eligibility.js";
import type { ReportsConfigSchema } from "#modules/reports/reports.config.js";
import reportService from "#modules/reports/services/report.service.js";
import { snapshotOf } from "#modules/reports/snapshot.js";

const logger = loggerMaker("reports");

export default declareInteractionHandler<
  ModalSubmitInteraction,
  ReportsConfigSchema
>({
  customId: REPORT_MODAL_ID,
  access: "everyone",
  check: (interaction): interaction is ModalSubmitInteraction =>
    interaction.isModalSubmit(),
  execute: async (interaction, [channelId, messageId], config) => {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const alertChannel = config.get("alertChannel");
    if (!canPost(alertChannel) || !channelId || !messageId) {
      const usable = canPost(alertChannel);
      logger[usable ? "debug" : "warn"](
        `Report modal refused | reason = ${usable ? "incomplete custom id" : "alert channel missing or not usable"} | guildId = ${interaction.guildId} | userId = ${interaction.user.id}`
      );
      await interaction.editReply(config.t("menu.unconfigured"));
      return;
    }

    let message;
    try {
      const channel = await interaction.guild!.channels.fetch(channelId);
      if (!channel?.isTextBased()) {
        throw new Error(`Not a text channel | channelId = ${channelId}`);
      }
      message = await channel.messages.fetch(messageId);
    } catch (err) {
      const noAccess = isApiError(
        err,
        RESTJSONErrorCodes.MissingAccess,
        RESTJSONErrorCodes.MissingPermissions
      );
      const context = `noAccess = ${noAccess} | guildId = ${interaction.guildId} | channelId = ${channelId} | messageId = ${messageId} | userId = ${interaction.user.id}`;
      if (noAccess) {
        logger.warn({ err }, `Reported message unreadable | ${context}`);
      } else {
        logger.info({ err }, `Reported message unreadable | ${context}`);
      }
      await interaction.editReply(
        config.t(noAccess ? "menu.noAccess" : "menu.gone")
      );
      return;
    }

    const blocked = ineligibility(
      message,
      interaction.user.id,
      alertChannel.id
    );
    if (blocked) {
      await interaction.editReply(config.t(`menu.ineligible.${blocked}`));
      return;
    }

    const reason =
      interaction.fields.getTextInputValue("reason").trim() || null;
    const outcome = await reportService.report(
      interaction.client,
      config,
      snapshotOf(message),
      { userId: interaction.user.id, source: "menu", reason },
      false
    );
    await interaction.editReply(config.t(`menu.outcome.${outcome}`));
  },
});
