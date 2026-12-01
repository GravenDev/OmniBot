import {
  Collection,
  DiscordAPIError,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  RESTJSONErrorCodes,
  type PermissionOverwriteOptions,
} from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";

const store = vi.hoisted(() => ({
  ownedBy: vi.fn(),
  preference: vi.fn(),
  createChannel: vi.fn(),
  touchPreference: vi.fn(),
  channel: vi.fn(),
  channels: vi.fn(),
  hubs: vi.fn(),
  removeHub: vi.fn(),
  removeChannel: vi.fn(),
  updateChannel: vi.fn(),
}));
const panel = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn() }));

vi.mock("#lib/runtime/database.js", () => ({ default: {} }));
vi.mock("./store.service.js", () => ({ default: store }));
vi.mock("./panel.service.js", () => ({ default: panel }));

const { default: lifecycle } = await import("./lifecycle.service.js");

silenceLogs();

const config = { t: (key: string) => key } as any;
const hub = { channelId: "hub", nameTemplate: "Salon de {user}", userLimit: 0 };
const CONNECT = PermissionFlagsBits.Connect;

function apiError(code: number) {
  return new DiscordAPIError(
    { code, message: "error" },
    code,
    404,
    "PUT",
    "/channels/temp/permissions/ghost",
    {}
  );
}

function permissions(bits: bigint, missing: string[] = []) {
  return {
    bitfield: bits,
    has: (b: bigint) => (bits & b) === b,
    any: (b: bigint) => (bits & b) !== 0n,
    missing: () => missing,
  };
}

function bitsOf(options: PermissionOverwriteOptions, value: boolean): bigint {
  return PermissionsBitField.resolve(
    Object.entries(options)
      .filter(([, set]) => set === value)
      .map(([name]) => name as keyof typeof PermissionFlagsBits)
  );
}

function fakeOverwrites(
  reject: (id: string, options: PermissionOverwriteOptions) => boolean
) {
  const cache = new Collection<string, any>();
  return {
    cache,
    create: vi.fn(
      async (
        id: string,
        options: PermissionOverwriteOptions,
        { type }: { type: OverwriteType }
      ) => {
        if (reject(id, options)) {
          throw new Error("Missing Permissions");
        }
        cache.set(id, {
          id,
          type,
          allow: { bitfield: bitsOf(options, true) },
          deny: { bitfield: bitsOf(options, false) },
        });
      }
    ),
    delete: vi.fn(async (id: string) => {
      cache.delete(id);
    }),
  };
}

function setup({
  reject = (_id: string, _options: PermissionOverwriteOptions) => false,
  missing = [] as string[],
} = {}) {
  const created: any = {
    id: "temp",
    parent: null,
    permissionOverwrites: fakeOverwrites(reject),
    delete: vi.fn(async () => undefined),
  };
  created.fetch = vi.fn(async () => created);
  const me = { id: "bot", permissions: permissions(PermissionsBitField.All) };
  const moderator = {
    id: "mod",
    permissions: permissions(0n),
    permissionsIn: () => permissions(PermissionFlagsBits.MoveMembers),
    client: { user: { id: "bot" } },
  };
  const member: any = {
    id: "alice",
    displayName: "Alice",
    permissions: permissions(PermissionsBitField.All),
    user: { bot: false, username: "alice" },
    voice: { channelId: "hub", setChannel: vi.fn() },
  };
  const guild: any = {
    id: "g1",
    roles: { cache: new Collection() },
    members: {
      me,
      cache: new Map<string, any>([
        ["mod", moderator],
        ["alice", member],
      ]),
      fetch: vi.fn(async () => {
        throw new Error("Unknown Member");
      }),
    },
    channels: {
      cache: new Map(),
      create: vi.fn(async () => created),
    },
  };
  member.guild = guild;
  created.guild = guild;
  const hubChannel: any = {
    id: "hub",
    parent: null,
    bitrate: 64000,
    rtcRegion: null,
    permissionsFor: () => permissions(PermissionsBitField.All, missing),
    send: vi.fn(async () => ({ delete: vi.fn(async () => undefined) })),
  };
  guild.channels.cache.set("hub", hubChannel);
  return { guild, hubChannel, member, created };
}

function preference(change: Record<string, unknown>) {
  return {
    name: null,
    userLimit: null,
    locked: false,
    hidden: false,
    trusted: [],
    blocked: [],
    ...change,
  };
}

let nextMember = 0;

beforeEach(() => {
  vi.clearAllMocks();
  store.ownedBy.mockResolvedValue(null);
  store.preference.mockResolvedValue(null);
  store.createChannel.mockImplementation(async (row) => ({
    ...row,
    panelMessageId: null,
    createdAt: new Date(),
  }));
});

function freshMember(member: any) {
  member.id = `member-${nextMember++}`;
  member.guild.members.cache.set(member.id, member);
  return member;
}

describe("joinHub", () => {
  it("creates the channel, moves the member and posts the panel", async () => {
    const { hubChannel, member, created, guild } = setup();
    await lifecycle.joinHub(freshMember(member), hubChannel, hub, config);
    expect(guild.channels.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Salon de Alice" })
    );
    expect(
      created.permissionOverwrites.cache.get(member.id).allow.bitfield
    ).toBe(PermissionFlagsBits.ViewChannel | CONNECT);
    expect(member.voice.setChannel).toHaveBeenCalledWith(created);
    expect(panel.post).toHaveBeenCalled();
  });

  it("creates nothing and warns the member when the bot lacks a permission", async () => {
    const { hubChannel, member, guild } = setup({ missing: ["MoveMembers"] });
    await lifecycle.joinHub(freshMember(member), hubChannel, hub, config);
    expect(guild.channels.create).not.toHaveBeenCalled();
    expect(hubChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({ content: `<@${member.id}> hub.unavailable` })
    );
  });

  it("deletes the channel and warns the member when it cannot be set up", async () => {
    const { hubChannel, member, created } = setup({ reject: () => true });
    await lifecycle.joinHub(freshMember(member), hubChannel, hub, config);
    expect(created.delete).toHaveBeenCalled();
    expect(store.createChannel).not.toHaveBeenCalled();
    expect(member.voice.setChannel).not.toHaveBeenCalled();
  });

  it("opens the channel when a remembered lock is refused, instead of failing forever", async () => {
    const { hubChannel, member, created } = setup({
      reject: (_id, options) => options.Connect === false,
    });
    store.preference.mockResolvedValue(preference({ locked: true }));
    await lifecycle.joinHub(freshMember(member), hubChannel, hub, config);
    expect(created.delete).not.toHaveBeenCalled();
    expect(store.createChannel).toHaveBeenCalledWith(
      expect.objectContaining({ locked: false })
    );
    expect(member.voice.setChannel).toHaveBeenCalled();
  });

  it("drops remembered blocks of members who became moderators", async () => {
    const { hubChannel, member } = setup();
    store.preference.mockResolvedValue(
      preference({ blocked: ["mod", "troll"] })
    );
    await lifecycle.joinHub(freshMember(member), hubChannel, hub, config);
    expect(store.createChannel).toHaveBeenCalledWith(
      expect.objectContaining({ blocked: ["troll"] })
    );
  });

  it("gives no access to a trusted member it cannot find", async () => {
    const { hubChannel, member, created } = setup();
    store.preference.mockResolvedValue(preference({ trusted: ["ghost"] }));
    await lifecycle.joinHub(freshMember(member), hubChannel, hub, config);
    expect(created.permissionOverwrites.cache.has("ghost")).toBe(false);
  });

  it("forgets remembered blocks and trusts of members who left the guild", async () => {
    const { hubChannel, member, guild, created } = setup();
    guild.members.fetch.mockRejectedValue(
      apiError(RESTJSONErrorCodes.UnknownMember)
    );
    store.preference.mockResolvedValue(
      preference({ blocked: ["gone"], trusted: ["left"] })
    );
    await lifecycle.joinHub(freshMember(member), hubChannel, hub, config);
    expect(created.delete).not.toHaveBeenCalled();
    expect(store.createChannel).toHaveBeenCalledWith(
      expect.objectContaining({ blocked: [], trusted: [] })
    );
    expect(member.voice.setChannel).toHaveBeenCalledWith(created);
  });
});

describe("applyAccess", () => {
  it("undoes what it already wrote when Discord refuses an overwrite", async () => {
    const { created } = setup({ reject: (id) => id === "troll" });
    const state = {
      ownerId: "alice",
      locked: true,
      hidden: false,
      trusted: [],
      blocked: ["troll"],
    };
    await expect(
      lifecycle.applyAccess(created, "hub", state)
    ).rejects.toThrow();
    expect(created.permissionOverwrites.create).toHaveBeenCalled();
    expect([...created.permissionOverwrites.cache.keys()]).toEqual([]);
  });

  it("skips a member overwrite Discord no longer knows", async () => {
    const { created } = setup();
    const overwrites = created.permissionOverwrites;
    const write = overwrites.create.getMockImplementation();
    overwrites.create.mockImplementation(async (id: string, ...rest: any[]) => {
      if (id === "ghost") {
        throw apiError(RESTJSONErrorCodes.UnknownPermissionOverwrite);
      }
      return write(id, ...rest);
    });
    const state = {
      ownerId: "alice",
      locked: false,
      hidden: false,
      trusted: [],
      blocked: ["ghost"],
    };
    await lifecycle.applyAccess(created, "hub", state);
    expect(overwrites.cache.has("alice")).toBe(true);
    expect(overwrites.cache.has("ghost")).toBe(false);
  });

  it("keeps a trusted member's access when they cannot be fetched for now", async () => {
    const { created } = setup();
    const access = PermissionFlagsBits.ViewChannel | CONNECT;
    created.permissionOverwrites.cache.set("friend", {
      id: "friend",
      type: OverwriteType.Member,
      allow: { bitfield: access },
      deny: { bitfield: 0n },
    });
    created.guild.members.fetch.mockRejectedValue(new Error("socket hang up"));
    const state = {
      ownerId: "alice",
      locked: true,
      hidden: false,
      trusted: ["friend"],
      blocked: [],
    };

    await lifecycle.applyAccess(created, "hub", state);

    expect(created.permissionOverwrites.delete).not.toHaveBeenCalledWith(
      "friend"
    );
    expect(
      created.permissionOverwrites.cache.get("friend").allow.bitfield & access
    ).toBe(access);
  });

  it("diffs against the channel fetched from Discord, not a stale cache", async () => {
    const { created } = setup();
    const state = {
      ownerId: "alice",
      locked: false,
      hidden: false,
      trusted: ["friend"],
      blocked: [],
    };
    created.guild.members.cache.set("friend", {
      id: "friend",
      permissions: permissions(PermissionsBitField.All),
    });
    const stale = created.permissionOverwrites.cache;
    created.fetch = vi.fn(async () => {
      stale.set("friend", {
        id: "friend",
        type: OverwriteType.Member,
        allow: { bitfield: PermissionFlagsBits.ViewChannel | CONNECT },
        deny: { bitfield: 0n },
      });
      return created;
    });
    await lifecycle.applyAccess(
      created,
      "hub",
      { ...state, trusted: [] },
      state
    );
    expect(created.permissionOverwrites.delete).toHaveBeenCalledWith("friend");
  });
});

describe("memberLeft", () => {
  function channelWith(...members: { id: string; bot: boolean }[]) {
    return {
      id: "temp",
      members: new Collection(
        members.map(({ id, bot }) => [id, { id, user: { bot } }])
      ),
      delete: vi.fn(async () => undefined),
    } as any;
  }

  it("deletes the channel when only bots are left", async () => {
    store.channel.mockResolvedValue({ channelId: "temp", ownerId: "alice" });
    const channel = channelWith({ id: "music", bot: true });
    await lifecycle.memberLeft(channel, "alice", config.t);
    expect(channel.delete).toHaveBeenCalled();
    expect(panel.refresh).not.toHaveBeenCalled();
    expect(store.removeChannel).toHaveBeenCalledWith("temp");
  });

  it("keeps a channel with a human inside", async () => {
    store.channel.mockResolvedValue({ channelId: "temp", ownerId: "alice" });
    const channel = channelWith(
      { id: "music", bot: true },
      { id: "bob", bot: false }
    );
    await lifecycle.memberLeft(channel, "carol", config.t);
    expect(channel.delete).not.toHaveBeenCalled();
    expect(panel.refresh).not.toHaveBeenCalled();
    await lifecycle.memberLeft(channel, "alice", config.t);
    expect(panel.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("ownerMoved", () => {
  it("redraws the panel only when the owner comes or goes", async () => {
    const channel = { id: "c1" } as any;
    store.channel.mockResolvedValue({ channelId: "c1", ownerId: "owner" });
    await lifecycle.ownerMoved(channel, "guest", config.t);
    expect(panel.refresh).not.toHaveBeenCalled();
    await lifecycle.ownerMoved(channel, "owner", config.t);
    expect(panel.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("reconcile", () => {
  it("forgets hubs deleted while the module was disabled", async () => {
    const { guild } = setup();
    store.hubs.mockResolvedValue([
      { channelId: "hub" },
      { channelId: "deleted-hub" },
    ]);
    store.channels.mockResolvedValue([]);
    guild.channels.cache.get("hub").isVoiceBased = () => true;
    await lifecycle.reconcile(guild);
    expect(store.removeHub).toHaveBeenCalledTimes(1);
    expect(store.removeHub).toHaveBeenCalledWith("g1", "deleted-hub");
  });

  it("redraws the panel of a channel whose owner left while the bot was away", async () => {
    const temp = {
      id: "temp",
      isVoiceBased: () => true,
      members: new Collection([["bob", { id: "bob", user: { bot: false } }]]),
    };
    const guild = { id: "g1", channels: { cache: new Map([["temp", temp]]) } };
    const stored = {
      channelId: "temp",
      ownerId: "alice",
      createdAt: new Date(0),
    };
    store.hubs.mockResolvedValue([]);
    store.channels.mockResolvedValue([stored]);
    store.channel.mockResolvedValue(stored);
    await lifecycle.reconcile(guild as any);
    expect(panel.refresh).not.toHaveBeenCalled();
    await lifecycle.reconcile(guild as any, config.t);
    expect(panel.refresh).toHaveBeenCalledWith(temp, stored, config.t);
  });

  it("reconciles the channels together, a slow one holding none back", async () => {
    const temp = {
      id: "temp",
      isVoiceBased: () => true,
      members: new Collection([["bob", { id: "bob", user: { bot: false } }]]),
    };
    const guild = { id: "g1", channels: { cache: new Map([["temp", temp]]) } };
    const stored = {
      channelId: "temp",
      ownerId: "alice",
      createdAt: new Date(0),
    };
    let release!: (row: null) => void;
    store.hubs.mockResolvedValue([]);
    store.channels.mockResolvedValue([{ channelId: "slow" }, stored]);
    store.channel.mockImplementation((channelId: string) =>
      channelId === "slow"
        ? new Promise((resolve) => (release = resolve))
        : Promise.resolve(stored)
    );

    const done = lifecycle.reconcile(guild as any, config.t);
    await vi.waitFor(() => expect(panel.refresh).toHaveBeenCalled());

    release(null);
    await done;
    expect(panel.refresh).toHaveBeenCalledWith(temp, stored, config.t);
  });

  it("still reconciles the other channels when one fails", async () => {
    const temp = {
      id: "temp",
      isVoiceBased: () => true,
      members: new Collection([["bob", { id: "bob", user: { bot: false } }]]),
    };
    const guild = { id: "g1", channels: { cache: new Map([["temp", temp]]) } };
    const stored = {
      channelId: "temp",
      ownerId: "alice",
      createdAt: new Date(0),
    };
    store.hubs.mockResolvedValue([]);
    store.channels.mockResolvedValue([{ channelId: "broken" }, stored]);
    store.channel.mockImplementation(async (channelId: string) => {
      if (channelId === "broken") {
        throw new Error("database down");
      }
      return stored;
    });

    await expect(
      lifecycle.reconcile(guild as any, config.t)
    ).resolves.toBeUndefined();

    expect(panel.refresh).toHaveBeenCalledWith(temp, stored, config.t);
  });
});

describe("seatWaitingMembers", () => {
  it("still seats the other waiting members when one fails", async () => {
    const { guild, hubChannel, member } = setup();
    const first = freshMember({
      ...member,
      voice: { channelId: "hub", setChannel: vi.fn() },
    });
    const second = freshMember(member);
    hubChannel.isVoiceBased = () => true;
    hubChannel.members = new Collection([
      [first.id, first],
      [second.id, second],
    ]);
    store.hubs.mockResolvedValue([hub]);
    store.ownedBy.mockRejectedValueOnce(new Error("database down"));

    await expect(
      lifecycle.seatWaitingMembers(guild, config)
    ).resolves.toBeUndefined();

    expect(guild.channels.create).toHaveBeenCalledOnce();
    expect(second.voice.setChannel).toHaveBeenCalled();
  });
});
