import type { Message } from "discord.js";
import { declareEventListener } from "#lib/module/listener.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { ClashOfCodeConfigSchema } from "#modules/clash-of-code/clash-of-code.config.js";
import { parseClashLinks } from "#modules/clash-of-code/links.js";
import watcher from "#modules/clash-of-code/services/watcher.service.js";

const logger = loggerMaker("clash-of-code");

export default declareEventListener<"messageCreate", ClashOfCodeConfigSchema>({
  eventType: "messageCreate",

  async execute(message: Message, config) {
    if (!config || message.author.bot || !message.inGuild()) {
      return;
    }
    const handles = parseClashLinks(message.content);
    if (handles.length === 0) {
      return;
    }
    const channels = config.get("channels") ?? [];
    const parentId = message.channel.isThread()
      ? message.channel.parentId
      : null;
    if (
      channels.length > 0 &&
      !channels.some(
        (channel) => channel.id === message.channelId || channel.id === parentId
      )
    ) {
      logger.debug(
        `Clash link ignored | reason = channel not in configured channels | guildId = ${message.guildId} | channelId = ${message.channelId}`
      );
      return;
    }

    for (const handle of handles) {
      try {
        const result = await watcher.watch(message, handle);
        if (result === "watching" || result === "finished") {
          logger.info(
            `${result === "watching" ? "Clash watched" : "Clash ignored, already over"} | guildId = ${message.guildId} | handle = ${handle}`
          );
        }
      } catch (err) {
        logger.error(
          { err },
          `Could not watch the clash | guildId = ${message.guildId} | handle = ${handle}`
        );
      }
    }
  },
});
