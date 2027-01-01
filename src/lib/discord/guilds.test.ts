import type { Client, Guild } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchImage = vi.hoisted(() =>
  vi.fn(async (url: string | null) => (url ? `image:${url}` : null))
);
vi.mock("#lib/images/imaging.js", () => ({ fetchImage }));

const { fetchGuild, guildIcon } = await import("./guilds.js");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("fetchGuild", () => {
  const guild = { id: "g1" } as Guild;

  it("takes a cached guild without asking Discord", async () => {
    const fetch = vi.fn();
    const client = {
      guilds: { cache: new Map([["g1", guild]]), fetch },
    } as unknown as Client;

    expect(await fetchGuild(client, "g1")).toBe(guild);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks Discord for a guild missing from the cache, null when it fails", async () => {
    const found = {
      guilds: { cache: new Map(), fetch: async () => guild },
    } as unknown as Client;
    const gone = {
      guilds: {
        cache: new Map(),
        fetch: async () => {
          throw new Error("Unknown Guild");
        },
      },
    } as unknown as Client;

    expect(await fetchGuild(found, "g1")).toBe(guild);
    expect(await fetchGuild(gone, "g1")).toBeNull();
  });
});

describe("guildIcon", () => {
  it("fetches the icon as a PNG, at the size asked or as uploaded", async () => {
    const iconURL = vi.fn(() => "https://cdn/icon.png");
    const guild = { iconURL } as unknown as Guild;

    expect(await guildIcon(guild, 256)).toBe("image:https://cdn/icon.png");
    expect(iconURL).toHaveBeenLastCalledWith({ extension: "png", size: 256 });
    await guildIcon(guild);
    expect(iconURL).toHaveBeenLastCalledWith({ extension: "png" });
  });

  it("draws no icon for a guild without one, or no guild", async () => {
    expect(
      await guildIcon({ iconURL: () => null } as unknown as Guild)
    ).toBeNull();
    expect(await guildIcon(null)).toBeNull();
    expect(fetchImage).toHaveBeenCalledWith(null);
  });
});
