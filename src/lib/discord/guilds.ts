import type { Image } from "@napi-rs/canvas";
import type { Client, Guild, ImageSize } from "discord.js";
import { fetchImage } from "#lib/images/imaging.js";

/** A guild the bot is on, from the cache or Discord; null when it is not reachable. */
export async function fetchGuild(
  client: Client,
  guildId: string
): Promise<Guild | null> {
  return (
    client.guilds.cache.get(guildId) ??
    (await client.guilds.fetch(guildId).catch(() => null))
  );
}

/**
 * The server's icon, or null when it has none or it cannot be fetched. Without
 * a size, Discord sends the icon as it was uploaded.
 */
export function guildIcon(
  guild: Pick<Guild, "iconURL"> | null | undefined,
  size?: ImageSize
): Promise<Image | null> {
  return fetchImage(
    guild?.iconURL(size ? { extension: "png", size } : { extension: "png" }) ??
      null
  );
}
