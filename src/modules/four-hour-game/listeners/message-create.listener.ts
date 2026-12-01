import type { Message } from "discord.js";
import { declareEventListener } from "#lib/module/listener.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { isPlayerMessage } from "#modules/four-hour-game/channel-history.js";
import type { FourHourGameConfigSchema } from "#modules/four-hour-game/four-hour-game.config.js";
import fourHourGameService from "#modules/four-hour-game/services/four-hour-game.service.js";
import pointAnnouncementService from "#modules/four-hour-game/services/point-announcement.service.js";

const logger = loggerMaker("four-hour-game");

export default declareEventListener<"messageCreate", FourHourGameConfigSchema>({
  eventType: "messageCreate",

  async execute(message: Message, config) {
    if (!config || !isPlayerMessage(message) || !message.inGuild()) {
      return;
    }

    const channel = config.get("channel");
    const delay = config.get("delay");
    if (!channel || channel.id !== message.channelId || !(delay > 0)) {
      if (channel && channel.id === message.channelId) {
        logger.debug(
          `Message ignored | reason = invalid delay | guildId = ${message.guildId} | channelId = ${message.channelId}`
        );
      }
      return;
    }

    try {
      const result = await fourHourGameService.handleMessage(
        {
          guildId: message.guildId,
          channelId: message.channelId,
          messageId: message.id,
          authorId: message.author.id,
          sentAt: message.createdAt,
        },
        delay
      );

      if (result.kind !== "point") {
        logger.debug(
          `Message handled without point | outcome = ${result.kind} | guildId = ${message.guildId} | channelId = ${message.channelId} | messageId = ${message.id}`
        );
        return;
      }

      logger.info(
        `Point awarded | guildId = ${message.guildId} | channelId = ${message.channelId} | messageId = ${message.id} | userId = ${result.winnerId} | score = ${result.score} | heldSeconds = ${result.heldSeconds}`
      );

      await pointAnnouncementService.announcePoint(
        message.channel,
        result,
        config
      );
    } catch (err) {
      logger.error(
        { err },
        `Failed to process game message | guildId = ${message.guildId} | messageId = ${message.id}`
      );
    }
  },
});
