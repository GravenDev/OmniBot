import {
  ChannelType,
  OverwriteType,
  RESTJSONErrorCodes,
  type CategoryChannel,
  type Guild,
  type GuildMember,
  type VoiceBasedChannel,
  type VoiceChannel,
} from "discord.js";
import { isApiError } from "#lib/discord/errors.js";
import { fetchMember } from "#lib/discord/moderation.js";
import { missingBotPermissions } from "#lib/discord/permissions.js";
import { declareService, type Service } from "#lib/module/service.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import { renderName } from "#modules/temp-voice/naming.js";
import {
  managedMembers,
  overwriteChanges,
  overwriteOptions,
  STAFF_PERMISSIONS,
  toOverwrite,
  type AccessState,
  type Overwrite,
} from "#modules/temp-voice/overwrites.js";
import {
  isProtected,
  REQUIRED_PERMISSIONS,
} from "#modules/temp-voice/permissions.js";
import type { TempVoiceConfig } from "#modules/temp-voice/temp-voice.config.js";
import panelService from "./panel.service.js";
import renames from "./renames.service.js";
import store, { type Hub, type TempChannel } from "./store.service.js";

const logger = loggerMaker("temp-voice");

const CREATE_COOLDOWN_MS = 10_000;
const NOTICE_LIFETIME_MS = 10_000;
const RECONCILE_GRACE_MS = 60_000;

function baseOverwrites(parent: CategoryChannel | null): Overwrite[] {
  return parent ? parent.permissionOverwrites.cache.map(toOverwrite) : [];
}

async function botMember(guild: Guild): Promise<GuildMember> {
  return guild.members.me ?? (await guild.members.fetchMe());
}

function botPermissions(
  me: GuildMember,
  parent: CategoryChannel | null
): bigint {
  return (parent ? parent.permissionsFor(me) : me.permissions).bitfield;
}

async function grantable(
  channel: VoiceBasedChannel,
  state: AccessState,
  hubId: string
): Promise<Map<string, bigint>> {
  const guild = channel.guild;
  const reference = guild.channels.cache.get(hubId) ?? channel.parent ?? null;
  const bits = new Map<string, bigint>();
  // In sequence: most are cached, and a miss is a member fetch Discord rate
  // limits per guild.
  for (const id of [state.ownerId, ...state.trusted]) {
    let member;
    try {
      member = guild.members.cache.get(id) ?? (await fetchMember(guild, id));
    } catch (err) {
      // A passing failure: the member keeps what the channel grants them now,
      // neither losing a trusted access nor gaining more than they had.
      logger.warn(
        { err },
        `Member not fetched, access kept as is | channelId = ${channel.id} | userId = ${id}`
      );
      bits.set(
        id,
        channel.permissionOverwrites.cache.get(id)?.allow.bitfield ?? 0n
      );
      continue;
    }
    if (!member) {
      bits.set(id, 0n);
      continue;
    }
    const permissions = reference
      ? reference.permissionsFor(member)
      : member.permissions;
    bits.set(id, permissions.bitfield);
  }
  return bits;
}

async function stillInGuild(guild: Guild, ids: string[]): Promise<string[]> {
  const kept: string[] = [];
  for (const id of ids) {
    const present =
      guild.members.cache.has(id) ||
      (await fetchMember(guild, id).then(
        (member) => member !== null,
        () => true
      ));
    if (present) {
      kept.push(id);
    }
  }
  return kept;
}

function staffRoles(guild: Guild): Set<string> {
  return new Set(
    guild.roles.cache
      .filter((role) => role.permissions.any(STAFF_PERMISSIONS))
      .map((role) => role.id)
  );
}

async function writeOverwrite(
  channel: VoiceBasedChannel,
  id: string,
  overwrite: Overwrite | undefined
): Promise<void> {
  if (overwrite) {
    try {
      await channel.permissionOverwrites.create(
        id,
        overwriteOptions(overwrite),
        { type: overwrite.type }
      );
    } catch (err) {
      if (
        overwrite.type !== OverwriteType.Member ||
        !isApiError(err, RESTJSONErrorCodes.UnknownPermissionOverwrite)
      ) {
        throw err;
      }
      logger.debug(
        { err },
        `Overwrite of a departed member skipped | channelId = ${channel.id} | id = ${id}`
      );
    }
  } else {
    await channel.permissionOverwrites.delete(id);
  }
}

function humanCount(channel: VoiceBasedChannel): number {
  return channel.members.filter((member) => !member.user.bot).size;
}

function voiceChannel(
  guild: Guild,
  channelId: string
): VoiceBasedChannel | null {
  const channel = guild.channels.cache.get(channelId);
  return channel?.isVoiceBased() ? channel : null;
}

async function notify(
  hub: VoiceBasedChannel,
  member: GuildMember,
  text: string
): Promise<void> {
  try {
    const message = await hub.send({
      content: `<@${member.id}> ${text}`,
      allowedMentions: { users: [member.id] },
    });
    setTimeout(() => {
      message.delete().catch(() => undefined);
    }, NOTICE_LIFETIME_MS).unref();
  } catch (err) {
    logger.debug(
      { err },
      `Hub notice not posted | guildId = ${hub.guild.id} | channelId = ${hub.id} | userId = ${member.id}`
    );
  }
}

async function moveTo(
  member: GuildMember,
  channel: VoiceBasedChannel
): Promise<boolean> {
  try {
    await member.voice.setChannel(channel);
    return true;
  } catch (err) {
    const forbidden = isApiError(
      err,
      RESTJSONErrorCodes.MissingAccess,
      RESTJSONErrorCodes.MissingPermissions
    );
    logger[forbidden ? "warn" : "debug"](
      { err },
      `Member not moved | guildId = ${member.guild.id} | userId = ${member.id} | channelId = ${channel.id}`
    );
    return false;
  }
}

/** Runs one channel's part of `reconcile`, its failure logged apart. */
async function settle(
  guild: Guild,
  channelId: string,
  run: () => Promise<void>
): Promise<void> {
  try {
    await run();
  } catch (err) {
    logger.error(
      { err },
      `Reconciliation failed | guildId = ${guild.id} | channelId = ${channelId}`
    );
  }
}

/** Creates, hands over and removes temporary channels, one change at a time per channel. */
class LifecycleService implements Service {
  /** Runs the changes of one channel, or of one member at a hub, in turn. */
  readonly queue = new KeyedQueue();
  private readonly lastCreation = new Map<string, number>();

  async applyAccess(
    channel: VoiceBasedChannel,
    hubId: string,
    state: AccessState,
    previous?: AccessState
  ): Promise<void> {
    const me = await botMember(channel.guild);
    const fresh = await channel.fetch(true);
    const current = fresh.permissionOverwrites.cache.map(toOverwrite);
    const changes = overwriteChanges(state, {
      everyoneId: channel.guild.id,
      botId: me.id,
      botPermissions: botPermissions(me, fresh.parent),
      base: baseOverwrites(fresh.parent),
      current,
      grantable: await grantable(fresh, state, hubId),
      staffRoles: staffRoles(channel.guild),
      released: previous ? managedMembers(previous) : [],
    });
    const isBot = (change: (typeof changes)[number]) =>
      change.kind === "set" && change.overwrite.id === me.id;
    changes.sort((a, b) => Number(isBot(b)) - Number(isBot(a)));

    const before = new Map(current.map((o) => [o.id, o]));
    const applied: string[] = [];
    try {
      for (const change of changes) {
        const id = change.kind === "set" ? change.overwrite.id : change.id;
        await writeOverwrite(
          fresh,
          id,
          change.kind === "set" ? change.overwrite : undefined
        );
        applied.push(id);
      }
    } catch (err) {
      for (const id of applied.reverse()) {
        await writeOverwrite(fresh, id, before.get(id)).catch(
          (undoErr: unknown) =>
            logger.error(
              { err: undoErr },
              `Overwrite not restored | channelId = ${channel.id} | id = ${id}`
            )
        );
      }
      throw err;
    }
  }

  private async returnToOwnChannel(
    member: GuildMember,
    hubChannel: VoiceBasedChannel
  ): Promise<boolean> {
    const existing = await store.ownedBy(member.guild.id, member.id);
    if (!existing) {
      return false;
    }
    return this.queue.run(existing.channelId, async () => {
      const channel = voiceChannel(member.guild, existing.channelId);
      if (!channel) {
        logger.debug(
          `Owned channel missing, record dropped | guildId = ${member.guild.id} | channelId = ${existing.channelId} | userId = ${member.id}`
        );
        await store.removeChannel(existing.channelId);
        return false;
      }
      if (!(await store.channel(existing.channelId))) {
        return false;
      }
      if (member.voice.channelId === hubChannel.id) {
        await moveTo(member, channel);
      }
      return true;
    });
  }

  joinHub(
    member: GuildMember,
    hubChannel: VoiceBasedChannel,
    hub: Hub,
    config: TempVoiceConfig
  ): Promise<void> {
    const guild = member.guild;
    const key = `${guild.id}:${member.id}`;
    return this.queue.run(key, async () => {
      if (member.voice.channelId !== hubChannel.id || member.user.bot) {
        return;
      }
      if (await this.returnToOwnChannel(member, hubChannel)) {
        return;
      }

      const now = Date.now();
      const last = this.lastCreation.get(key) ?? 0;
      if (now - last < CREATE_COOLDOWN_MS) {
        logger.debug(
          `Hub join refused | reason = cooldown | guildId = ${guild.id} | hubId = ${hubChannel.id} | userId = ${member.id}`
        );
        await notify(
          hubChannel,
          member,
          config.t("hub.cooldown", {
            time: `<t:${Math.ceil((last + CREATE_COOLDOWN_MS) / 1000)}:R>`,
          })
        );
        return;
      }

      const parent = hubChannel.parent;
      const missing = await missingBotPermissions(
        guild,
        parent ?? hubChannel,
        REQUIRED_PERMISSIONS
      );
      if (missing.length > 0) {
        logger.warn(
          `Missing permissions | guildId = ${guild.id} | hubId = ${hubChannel.id} | userId = ${member.id} | missing = ${missing.join(",")}`
        );
        await notify(hubChannel, member, config.t("hub.unavailable"));
        return;
      }

      const preference = await store.preference(guild.id, member.id);
      let state: AccessState = {
        ownerId: member.id,
        locked: preference?.locked ?? false,
        hidden: preference?.hidden ?? false,
        trusted: await stillInGuild(guild, preference?.trusted ?? []),
        blocked: (await stillInGuild(guild, preference?.blocked ?? [])).filter(
          (id) => {
            const blocked = guild.members.cache.get(id);
            return !blocked || !isProtected(blocked, hubChannel);
          }
        ),
      };
      this.lastCreation.set(key, now);
      setTimeout(() => {
        if (this.lastCreation.get(key) === now) {
          this.lastCreation.delete(key);
        }
      }, CREATE_COOLDOWN_MS).unref();
      let channel: VoiceChannel;
      try {
        channel = await guild.channels.create({
          name: preference?.name ?? renderName(hub.nameTemplate, member),
          type: ChannelType.GuildVoice,
          userLimit: preference?.userLimit ?? hub.userLimit,
          bitrate: hubChannel.bitrate,
          ...(parent && { parent: parent.id }),
          ...(hubChannel.rtcRegion && { rtcRegion: hubChannel.rtcRegion }),
          reason: `Temporary voice channel of ${member.user.username}`,
        });
      } catch (err) {
        logger.error(
          { err },
          `Temporary channel not created | guildId = ${guild.id} | userId = ${member.id}`
        );
        await notify(hubChannel, member, config.t("hub.unavailable"));
        return;
      }

      let row: TempChannel;
      try {
        try {
          await this.applyAccess(channel, hubChannel.id, state);
        } catch (err) {
          if (!state.locked && !state.hidden) {
            throw err;
          }
          logger.warn(
            { err },
            `Remembered lock not applied, opening the channel | channelId = ${channel.id}`
          );
          state = { ...state, locked: false, hidden: false };
          await this.applyAccess(channel, hubChannel.id, state);
        }
        row = await store.createChannel({
          channelId: channel.id,
          guildId: guild.id,
          hubId: hubChannel.id,
          ownerId: member.id,
          locked: state.locked,
          hidden: state.hidden,
          trusted: state.trusted,
          blocked: state.blocked,
        });
      } catch (err) {
        logger.error(
          { err },
          `Temporary channel not set up | guildId = ${guild.id} | channelId = ${channel.id}`
        );
        await channel.delete().catch(() => undefined);
        await notify(hubChannel, member, config.t("hub.unavailable"));
        return;
      }
      if (preference) {
        await store.touchPreference(guild.id, member.id);
      }

      if (!(await moveTo(member, channel))) {
        await this.removeTempChannel(channel, row, "abandoned");
        return;
      }

      logger.info(
        `Temporary channel created | guildId = ${guild.id} | channelId = ${channel.id} | ownerId = ${member.id}`
      );
      await panelService.post(channel, row, config.t, true);
    });
  }

  async removeTempChannel(
    channel: VoiceBasedChannel | null,
    row: TempChannel,
    reason: "empty" | "abandoned" | "deleted" | "owner"
  ): Promise<boolean> {
    if (channel) {
      try {
        await channel.delete();
      } catch (err) {
        logger.warn(
          { err },
          `Temporary channel not deleted | channelId = ${channel.id}`
        );
        return false;
      }
    }
    await store.removeChannel(row.channelId);
    renames.forget(row.channelId);
    logger.info(
      `Temporary channel removed | guildId = ${row.guildId} | channelId = ${row.channelId} | reason = ${reason}`
    );
    return true;
  }

  memberLeft(
    channel: VoiceBasedChannel,
    userId: string,
    t: TFunction
  ): Promise<void> {
    return this.queue.run(channel.id, async () => {
      const row = await store.channel(channel.id);
      if (!row) {
        return;
      }
      if (humanCount(channel) === 0) {
        await this.removeTempChannel(channel, row, "empty");
      } else if (row.ownerId === userId) {
        await panelService.refresh(channel, row, t);
      }
    });
  }

  ownerMoved(
    channel: VoiceBasedChannel,
    userId: string,
    t: TFunction
  ): Promise<void> {
    return this.queue.run(channel.id, async () => {
      const row = await store.channel(channel.id);
      if (row?.ownerId === userId) {
        await panelService.refresh(channel, row, t);
      }
    });
  }

  channelDeleted(guild: Guild, channelId: string): Promise<void> {
    return this.queue.run(channelId, async () => {
      if (await store.removeHub(guild.id, channelId)) {
        logger.info(
          `Hub deleted with its channel | guildId = ${guild.id} | channelId = ${channelId}`
        );
      }
      const row = await store.channel(channelId);
      if (row) {
        await this.removeTempChannel(null, row, "deleted");
      }
    });
  }

  async reconcile(guild: Guild, t?: TFunction): Promise<void> {
    const now = Date.now();
    const hubs = (await store.hubs(guild.id)).filter(
      (hub) => !voiceChannel(guild, hub.channelId)
    );
    const rows = await store.channels(guild.id);
    // Together: each hub and channel has its own row, Discord channel and queue.
    await Promise.allSettled([
      ...hubs.map((hub) =>
        settle(guild, hub.channelId, async () => {
          await store.removeHub(guild.id, hub.channelId);
          logger.info(
            `Deleted hub forgotten | guildId = ${guild.id} | channelId = ${hub.channelId}`
          );
        })
      ),
      ...rows.map((row) =>
        settle(guild, row.channelId, () =>
          this.queue.run(row.channelId, () =>
            this.reconcileChannel(guild, row, now, t)
          )
        )
      ),
    ]);
  }

  private async reconcileChannel(
    guild: Guild,
    row: TempChannel,
    now: number,
    t: TFunction | undefined
  ): Promise<void> {
    // Read again once the queue is ours: an event may have changed it meanwhile.
    const current = await store.channel(row.channelId);
    if (!current) {
      return;
    }
    const channel = voiceChannel(guild, current.channelId);
    if (!channel) {
      await this.removeTempChannel(null, current, "deleted");
      return;
    }
    if (
      humanCount(channel) === 0 &&
      now - current.createdAt.getTime() > RECONCILE_GRACE_MS
    ) {
      await this.removeTempChannel(channel, current, "empty");
    } else if (t && !channel.members.has(current.ownerId)) {
      await panelService.refresh(channel, current, t);
    }
  }

  async seatWaitingMembers(
    guild: Guild,
    config: TempVoiceConfig
  ): Promise<void> {
    // In sequence: a seat may create a channel, a route Discord limits per guild.
    for (const hub of await store.hubs(guild.id)) {
      const hubChannel = voiceChannel(guild, hub.channelId);
      for (const member of hubChannel?.members.values() ?? []) {
        try {
          await this.joinHub(member, hubChannel!, hub, config);
        } catch (err) {
          // The other waiting members are still seated.
          logger.error(
            { err },
            `Waiting member not seated | guildId = ${guild.id} | channelId = ${hub.channelId} | userId = ${member.id}`
          );
        }
      }
    }
  }
}

export default declareService(new LifecycleService());
