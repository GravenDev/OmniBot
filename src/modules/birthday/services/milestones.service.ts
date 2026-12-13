import { logGuildFailure } from "#lib/discord/errors.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import type { ConfigProvider } from "#lib/module/config.js";
import { declareService, type Service } from "#lib/module/service.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { milestoneEmbed } from "#modules/birthday/announcements.js";
import type { BirthdayConfigSchema } from "#modules/birthday/birthday.config.js";
import {
  expectedFirstCollision,
  newMilestones,
  sharedDates,
} from "#modules/birthday/paradox.js";
import birthdayService from "./birthday.service.js";

const logger = loggerMaker("birthday");

class MilestonesService implements Service {
  private readonly queue = new KeyedQueue();

  /**
   * Records the birthday paradox milestones the guild's registrations just
   * reached, and announces them when the guild wants it. Only aggregate figures
   * are posted: never who registered, nor which date is shared.
   */
  check(
    guildId: string,
    config: ConfigProvider<BirthdayConfigSchema>
  ): Promise<void> {
    return this.queue.run(guildId, async () => {
      const entries = await birthdayService.list(guildId);
      const state = await birthdayService.getState(guildId);
      const reached = newMilestones(
        entries.length,
        sharedDates(entries).length > 0,
        state.milestones
      );
      if (reached.length === 0) {
        return;
      }
      await birthdayService.recordMilestones(
        guildId,
        reached,
        reached.includes("first-collision") ? entries.length : null
      );

      const channel = config.get("channel");
      if (!config.get("paradoxMilestones") || !channel?.isSendable()) {
        return;
      }
      for (const milestone of reached) {
        await channel
          .send({
            embeds: [
              milestoneEmbed(config.t, milestone, {
                count: entries.length,
                expectedFirstCollision: expectedFirstCollision(),
                locale: config.locale,
              }),
            ],
            allowedMentions: NO_MENTIONS,
          })
          .catch((err: unknown) =>
            logGuildFailure(
              logger,
              err,
              `Failed to announce a paradox milestone | guildId = ${guildId}`
            )
          );
      }
    });
  }
}

export default declareService(new MilestonesService());
