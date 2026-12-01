import { removeOnChannelDelete } from "#lib/module/listener.js";
import store from "#modules/autoreact/services/store.service.js";

export default removeOnChannelDelete(
  "autoreact",
  "Auto-reaction",
  (guildId, channelId) => store.remove(guildId, channelId)
);
