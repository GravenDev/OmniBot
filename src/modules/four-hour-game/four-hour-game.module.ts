import { GatewayIntentBits, Partials } from "discord.js";
import { defineModule } from "#lib/module/module.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import jd4hAdminCommand from "./commands/jd4h-admin.command.js";
import jd4hCommand from "./commands/jd4h.command.js";
import { fourHourGameConfigSchema } from "./four-hour-game.config.js";
import leaderboardPageButton from "./interactions/leaderboard-page.button.js";
import guildReturnListeners from "./listeners/guild-return.listener.js";
import messageCreateListener from "./listeners/message-create.listener.js";
import messageDeleteBulkListener from "./listeners/message-delete-bulk.listener.js";
import messageDeleteListener from "./listeners/message-delete.listener.js";
import dailyService from "./services/daily.service.js";
import fourHourGameService from "./services/four-hour-game.service.js";
import roundSyncService from "./services/round-sync.service.js";
import { fourHourGameTasks } from "./tasks.js";

const logger = loggerMaker("four-hour-game");

const fourHourGameModule = defineModule({
  id: "four-hour-game",
  name: "4h Game",
  description:
    "Score a point when your message stays the last one in the game channel for the configured delay, and a daily point for the longest hold of the day.",
  version: "1.1.1",
  author: "LoicR",

  config: fourHourGameConfigSchema,

  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],

  partials: [Partials.Message],

  onLoad(client, registry) {
    registry.register(messageCreateListener);
    registry.register(messageDeleteListener);
    registry.register(messageDeleteBulkListener);
    for (const listener of guildReturnListeners(fourHourGameModule)) {
      registry.register(listener);
    }
    registry.register(jd4hCommand);
    registry.register(jd4hAdminCommand);
    registry.register(leaderboardPageButton);
    for (const task of fourHourGameTasks(fourHourGameModule)) {
      registry.register(task);
    }

    const { reserved, done } = roundSyncService.syncAllRounds(
      client,
      fourHourGameModule
    );
    fourHourGameService.waitForStartup(reserved);
    done
      .then(() => dailyService.closeAllDays(client, fourHourGameModule))
      .catch((err: unknown) =>
        logger.error({ err }, "Failed to sync rounds and close days at startup")
      );
  },

  // A failure cancels the install, rather than enabling the module on the
  // round left from its previous install.
  async onInstall(_client, guild) {
    await fourHourGameService.resetRound(guild.id);
    logger.info(`Module installed | guildId = ${guild.id}`);
  },

  onUninstall(_client, guild) {
    logger.info(`Module uninstalled | guildId = ${guild.id}`);
  },

  deleteMemberData: (guildId, userId) =>
    fourHourGameService.forgetMember(guildId, userId),
});

export default fourHourGameModule;
