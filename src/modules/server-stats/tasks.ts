import { AttachmentBuilder, type Client } from "discord.js";
import configService from "#core/config/services/config.service.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import type { Module } from "#lib/module/module.js";
import { declareTask } from "#lib/module/task.js";
import { forEachGuild } from "#lib/runtime/guild-loop.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { addDays, dayOf, RETENTION_DAYS, TIMEZONE } from "./day.js";
import type { ServerStatsConfigSchema } from "./server-stats.config.js";
import store from "./services/store.service.js";
import views from "./services/views.service.js";
import { channelShown } from "./tracking.js";

const logger = loggerMaker("server-stats");

export async function postReport(
  client: Client<true>,
  module: Module<ServerStatsConfigSchema>,
  guildId: string,
  day: Date
): Promise<void> {
  const config = await configService.getConfigForModuleIn(module, guildId);
  const channel = config.get("reportChannel");
  if (!channel?.isSendable()) {
    logger[channel ? "warn" : "debug"](
      `Daily report skipped | reason = ${channel ? "report channel not sendable" : "no report channel"} | guildId = ${guildId}`
    );
    return;
  }
  const guild = await client.guilds.fetch(guildId);
  const report = await views.statsReport(
    guild,
    { from: day, to: day },
    {
      now: new Date(),
      channelShown: channelShown(guild, config),
      showTopMembers: config.get("showTopMembers"),
      t: config.t,
      locale: config.locale,
    }
  );
  if (!report) {
    logger.info(
      `Daily report skipped | reason = no data for the day | guildId = ${guildId}`
    );
    return;
  }
  await channel.send({
    content: report.content,
    files: [new AttachmentBuilder(report.image, { name: "server-stats.png" })],
    allowedMentions: NO_MENTIONS,
  });
  logger.info(
    `Daily report posted | guildId = ${guildId} | channelId = ${channel.id}`
  );
}

export function serverStatsTasks(module: Module<ServerStatsConfigSchema>) {
  return [
    declareTask({
      id: "daily-report",
      schedule: "0 0 * * *",
      timezone: TIMEZONE,
      async run(client) {
        const day = addDays(dayOf(new Date()), -1);
        await forEachGuild(
          client,
          await moduleService.getActivatedGuildIds(module.id),
          (guild) => postReport(client, module, guild.id, day),
          { action: "post the daily report", logger }
        );
      },
    }),
  ];
}

export function serverStatsMaintenanceTasks() {
  return [
    declareTask({
      id: "purge",
      schedule: "0 0 * * *",
      timezone: TIMEZONE,
      async run() {
        const day = addDays(dayOf(new Date()), -1);
        await store.purgeBefore(addDays(day, -RETENTION_DAYS));
      },
    }),
  ];
}
