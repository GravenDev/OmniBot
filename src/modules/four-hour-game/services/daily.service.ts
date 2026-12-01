import type { Client } from "discord.js";
import configService from "#core/config/services/config.service.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import type { Module } from "#lib/module/module.js";
import { declareService, type Service } from "#lib/module/service.js";
import { forEachGuild } from "#lib/runtime/guild-loop.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { FourHourGameConfigSchema } from "#modules/four-hour-game/four-hour-game.config.js";
import { buildDailyPointEmbed } from "#modules/four-hour-game/point-announcement.js";
import { ANNOUNCEMENT_OPTIONS } from "#modules/four-hour-game/rendering/announcement.js";
import fourHourGameService from "./four-hour-game.service.js";
import winnerAvatarService from "./winner-avatar.service.js";

const logger = loggerMaker("four-hour-game");

class DailyService implements Service {
  async closeDays(
    module: Module<FourHourGameConfigSchema>,
    guildId: string
  ): Promise<void> {
    const config = await configService.getConfigForModuleIn(module, guildId);
    const channel = config.get("channel");
    const points = await fourHourGameService.closeDays(
      guildId,
      channel?.id ?? null
    );
    if (points.length === 0) {
      logger.debug(`No daily point to announce | guildId = ${guildId}`);
      return;
    }
    // A configured channel is always a guild channel: isDMBased() only narrows
    // the type, so the avatars can be taken through channel.guild.
    if (!channel?.isSendable() || channel.isDMBased()) {
      logger[channel ? "warn" : "debug"](
        `Daily points not announced | reason = ${channel ? "game channel not sendable" : "no game channel"} | guildId = ${guildId} | channelId = ${channel?.id ?? "none"} | count = ${points.length}`
      );
      return;
    }
    logger.info(
      `Closing days | guildId = ${guildId} | channelId = ${channel.id} | count = ${points.length}`
    );

    // In sequence: the days are announced in the order they were closed.
    for (const point of points) {
      try {
        // The standings at the end of that day, not today's.
        const { score, rank } = await fourHourGameService.getDailyRank(
          guildId,
          point.userId,
          point.day
        );
        await channel.send({
          embeds: [
            buildDailyPointEmbed(
              {
                ...point,
                total: score,
                rank,
                avatarUrl: await winnerAvatarService.fetchWinnerAvatar(
                  channel.guild,
                  point.userId
                ),
              },
              config
            ),
          ],
          ...ANNOUNCEMENT_OPTIONS,
        });
        logger.info(
          `Daily point announced | guildId = ${guildId} | day = ${point.day} | userId = ${point.userId}`
        );
      } catch (err) {
        logger.error(
          { err },
          `Failed to announce the daily point | guildId = ${guildId} | day = ${point.day}`
        );
      }
    }
  }

  async closeAllDays(
    client: Client,
    module: Module<FourHourGameConfigSchema>
  ): Promise<void> {
    await forEachGuild(
      client,
      await moduleService.getActivatedGuildIds(module.id),
      (guild) => this.closeDays(module, guild.id),
      { action: "close the day", logger }
    );
  }
}

export default declareService(new DailyService());
