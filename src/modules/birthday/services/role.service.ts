import { logGuildFailure } from "#lib/discord/errors.js";
import { loadAllMembers } from "#lib/discord/guild-members.js";
import type { ConfigProvider } from "#lib/module/config.js";
import { declareService, type Service } from "#lib/module/service.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { BirthdayConfigSchema } from "#modules/birthday/birthday.config.js";

const logger = loggerMaker("birthday");

class RoleService implements Service {
  /**
   * Takes the birthday role back from a member whose birthday is no longer
   * announced, without waiting for the next day.
   */
  async drop(
    config: ConfigProvider<BirthdayConfigSchema>,
    guildId: string,
    userId: string
  ): Promise<void> {
    const role = config.get("role");
    const member = role?.members.get(userId);
    if (!role || !member) {
      return;
    }
    await member.roles
      .remove(role)
      .catch((err: unknown) =>
        logGuildFailure(
          logger,
          err,
          `Failed to take back the birthday role | guildId = ${guildId}`
        )
      );
  }

  /**
   * Takes the birthday role back from everyone who holds it, when the module
   * is uninstalled: no daily run will take it back afterwards.
   */
  async dropAll(
    config: ConfigProvider<BirthdayConfigSchema>,
    guildId: string
  ): Promise<void> {
    const role = config.get("role");
    if (!role) {
      return;
    }
    // role.members only lists cached members: after a restart, those who
    // got the role before it would keep it for good. A failed load still
    // leaves the cached ones to take it back from.
    await loadAllMembers(role.guild).catch((err: unknown) =>
      logGuildFailure(
        logger,
        err,
        `Failed to load every member to take back the birthday role | guildId = ${guildId}`
      )
    );
    // In sequence: Discord rate limits role changes per guild.
    for (const member of role.members.values()) {
      await member.roles
        .remove(role)
        .catch((err: unknown) =>
          logGuildFailure(
            logger,
            err,
            `Failed to take back the birthday role | guildId = ${guildId}`
          )
        );
    }
  }
}

export default declareService(new RoleService());
