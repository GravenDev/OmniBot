import { removeOnChannelDelete } from "#lib/module/listener.js";
import store from "#modules/sticky/services/store.service.js";

export default removeOnChannelDelete("sticky", "Sticky", (guildId, channelId) =>
  store.remove(guildId, channelId)
);
