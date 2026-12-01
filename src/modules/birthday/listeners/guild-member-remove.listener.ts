import { declareEventListener } from "#lib/module/listener.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { BirthdayConfigSchema } from "#modules/birthday/birthday.config.js";
import birthdayService from "#modules/birthday/services/birthday.service.js";

const logger = loggerMaker("birthday");

// A member who leaves takes their birthday with them. Departures the bot
// misses (while down, or the module skipped) are caught by the daily
// `sweep-departures` maintenance task.
export default declareEventListener<"guildMemberRemove", BirthdayConfigSchema>({
  eventType: "guildMemberRemove",
  async execute(member, config) {
    if (!config) {
      return;
    }
    if (await birthdayService.remove(member.guild.id, member.id)) {
      logger.info(
        `Departed member's birthday removed | guildId = ${member.guild.id} | userId = ${member.id}`
      );
    }
  },
});
