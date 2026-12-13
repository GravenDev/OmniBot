import {
  AttachmentBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type Client,
} from "discord.js";
import configService from "#core/config/services/config.service.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import { postCard } from "#lib/images/post-card.js";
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
  const message = {
    content: report.content,
    allowedMentions: NO_MENTIONS,
    // An automatic announcement, like the other modules' daily posts: no push.
    flags: MessageFlags.SuppressNotifications,
  } as const;
  const posted = await postCard(
    logger,
    `the daily report | guildId = ${guildId}`,
    async () =>
      new AttachmentBuilder(report.image, { name: "server-stats.png" }),
    (card) => channel.send({ ...message, files: [card] })
  );
  if (!posted) {
    // The report is all in its image: the heading alone would say nothing.
    // The staff reading it learns that the image is missing, and what to fix
    // when the permission is known to be what lacks.
    const me = guild.members.me;
    const cannotAttach =
      !channel.isDMBased() &&
      me !== null &&
      channel.permissionsFor(me)?.has(PermissionFlagsBits.AttachFiles) ===
        false;
    const reason = cannotAttach ? "report.imageRefused" : "report.imageMissing";
    await channel.send({
      ...message,
      content: `${report.content}\n${config.t(reason)}`,
    });
  }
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
