import { GatewayIntentBits } from "discord.js";
import { defineModule } from "#lib/module/module.js";
import chessCommand from "#modules/chess/commands/chess.command.js";
import accountButton from "#modules/chess/interactions/account.button.js";
import accountModal from "#modules/chess/interactions/account.modal.js";
import actionButton from "#modules/chess/interactions/action.button.js";
import autoplayButton from "#modules/chess/interactions/autoplay.button.js";
import jumpModal from "#modules/chess/interactions/jump.modal.js";
import listButton from "#modules/chess/interactions/list.button.js";
import liveButton from "#modules/chess/interactions/live.button.js";
import navButton from "#modules/chess/interactions/nav.button.js";
import openButton from "#modules/chess/interactions/open.button.js";
import pgnModal from "#modules/chess/interactions/pgn.modal.js";
import pickButton from "#modules/chess/interactions/pick.button.js";
import rangeModal from "#modules/chess/interactions/range.modal.js";
import stopButton from "#modules/chess/interactions/stop.button.js";
import watchButton from "#modules/chess/interactions/watch.button.js";
import channelDeleteListener from "#modules/chess/listeners/channel-delete.listener.js";
import accountStore from "#modules/chess/services/account.service.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import liveStore from "#modules/chess/services/live-store.service.js";
import ratingEmojis from "#modules/chess/services/rating-emojis.service.js";
import watcher from "#modules/chess/services/watcher.service.js";
import { chessTasks } from "./tasks.js";

const chessModule = defineModule({
  id: "chess",
  name: "Chess",
  description:
    "Lists recent Lichess and Chess.com games, follows games in progress, draws an image board and analyses games with rating badges and a report.",
  version: "1.0.0",
  author: "RedsTom",

  intents: [GatewayIntentBits.Guilds],

  async onLoad(client, registry) {
    // Never throws: without the emojis, the badges show as text until the
    // hourly task loads them.
    await ratingEmojis.ensure(client);
    watcher.attach(client, chessModule);

    registry.register(chessCommand);
    registry.register(pgnModal);
    registry.register(jumpModal);
    registry.register(rangeModal);
    registry.register(accountModal);
    registry.register(listButton);
    registry.register(pickButton);
    registry.register(navButton);
    registry.register(actionButton);
    registry.register(autoplayButton);
    registry.register(accountButton);
    registry.register(liveButton);
    registry.register(watchButton);
    registry.register(stopButton);
    registry.register(openButton);
    registry.register(channelDeleteListener);
    for (const task of chessTasks()) registry.register(task);
  },

  // A watch keeps who started it: it leaves with the member's data, and with
  // the module. The public message stays, frozen on its last position. The
  // linked accounts go even when the watches fail: each part is deleted apart,
  // and the first failure is rethrown so the member is told.
  async deleteMemberData(guildId, userId) {
    const [watches, accounts] = await Promise.allSettled([
      liveStore.removeMember(guildId, userId),
      accountStore.removeUser(userId),
    ]);
    if (watches.status === "fulfilled") {
      for (const id of watches.value) watcher.forget(id);
    }
    for (const result of [watches, accounts]) {
      if (result.status === "rejected") throw result.reason;
    }
  },

  async onUninstall(_client, guild) {
    const ids = await liveStore.removeGuild(guild.id);
    for (const id of ids) watcher.forget(id);
    autoplay.stopGuild(guild.id);
  },
});

export default chessModule;
