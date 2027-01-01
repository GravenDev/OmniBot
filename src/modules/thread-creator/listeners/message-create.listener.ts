import { ChannelType, type Message } from "discord.js";
import { declareEventListener } from "#lib/module/listener.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import threadCreatorService from "#modules/thread-creator/services/thread-creator.service.js";
import type { ThreadCreatorConfigSchema } from "#modules/thread-creator/thread-creator.config.js";

const logger = loggerMaker("thread-creator");

export default declareEventListener<"messageCreate", ThreadCreatorConfigSchema>(
  {
    eventType: "messageCreate",

    async execute(message: Message, config) {
      // Ignorer les messages des bots
      if (message.author.bot) {
        return;
      }
      // A pin, a boost or a member joining is no question to thread.
      if (message.system) {
        return;
      }

      // Ne traiter que les messages dans les serveurs
      if (!message.guild) {
        return;
      }

      // Ne traiter que les messages dans les canaux textuels
      if (message.channel.type !== ChannelType.GuildText) {
        return;
      }

      // Ignorer les messages dans les fils de discussion
      if (message.channel.isThread()) {
        return;
      }

      if (!config) {
        return;
      }

      try {
        threadCreatorService.scheduleThreadForMessage(message, config);
      } catch (error) {
        logger.error(
          { err: error },
          `Thread scheduling failed | guildId = ${message.guildId} | channelId = ${message.channelId} | messageId = ${message.id}`
        );
      }
    },
  }
);
