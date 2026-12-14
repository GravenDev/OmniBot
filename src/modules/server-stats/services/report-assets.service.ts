import type { Guild } from "discord.js";
import { guildIcon } from "#lib/discord/guilds.js";
import { resolvePlayers } from "#lib/discord/players.js";
import { fetchImage } from "#lib/images/imaging.js";
import { declareService, type Service } from "#lib/module/service.js";
import { customEmojiId } from "#modules/server-stats/emoji.js";
import type { ReportAssets } from "#modules/server-stats/report.js";
import type { DailyStats } from "./store.service.js";

async function emojiImages(
  reactions: DailyStats["topReactions"]
): Promise<ReportAssets["emojis"]> {
  const custom = reactions.flatMap(({ id }) => {
    const emojiId = customEmojiId(id);
    return emojiId === null ? [] : [{ key: id, emojiId }];
  });
  const images = await Promise.all(
    custom.map(({ emojiId }) =>
      fetchImage(`https://cdn.discordapp.com/emojis/${emojiId}.png?size=64`)
    )
  );
  return new Map(custom.map(({ key }, index) => [key, images[index]!]));
}

class ReportAssetsService implements Service {
  // The guild's icon, the custom emojis and the top members, read together.
  async fetch(
    guild: Guild,
    stats: DailyStats,
    showTopMembers: boolean
  ): Promise<ReportAssets> {
    const [icon, emojis, players] = await Promise.all([
      guildIcon(guild, 256),
      emojiImages(stats.topReactions),
      showTopMembers
        ? resolvePlayers(
            guild.client,
            guild.id,
            stats.topMembers.map((member) => member.id)
          )
        : null,
    ]);
    return { icon, emojis, players };
  }
}

export default declareService(new ReportAssetsService());
