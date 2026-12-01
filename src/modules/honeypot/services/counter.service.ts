import {
  type EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type Guild,
  type GuildTextBasedChannel,
} from "discord.js";
import { isApiError } from "#lib/discord/errors.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import type { ConfigProvider } from "#lib/module/config.js";
import { declareService, type Service } from "#lib/module/service.js";
import prisma from "#lib/runtime/database.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { counterEmbed } from "#modules/honeypot/counter.js";
import type { HoneypotConfigSchema } from "#modules/honeypot/honeypot.config.js";

type Config = ConfigProvider<HoneypotConfigSchema>;

const logger = loggerMaker("honeypot");

interface Counter {
  count: number;
  channelId: string | null;
  messageId: string | null;
}

async function postCounter(
  channel: GuildTextBasedChannel,
  counter: Counter,
  embed: EmbedBuilder
): Promise<string> {
  if (counter.channelId === channel.id && counter.messageId) {
    try {
      await channel.messages.edit(counter.messageId, { embeds: [embed] });
      return counter.messageId;
    } catch (error) {
      if (!isApiError(error, RESTJSONErrorCodes.UnknownMessage)) {
        throw error;
      }
    }
  }
  const sent = await channel.send({
    embeds: [embed],
    allowedMentions: NO_MENTIONS,
    flags: MessageFlags.SuppressNotifications,
  });
  return sent.id;
}

async function removeStale(guild: Guild, counter: Counter): Promise<void> {
  if (!counter.channelId || !counter.messageId) {
    return;
  }
  const channel = guild.channels.cache.get(counter.channelId);
  if (!channel?.isTextBased()) {
    return;
  }
  await channel.messages.delete(counter.messageId).catch(() => undefined);
}

async function saveMessage(
  guild: Guild,
  channelId: string | null,
  messageId: string | null
): Promise<void> {
  await prisma.honeypotCounter.update({
    where: { guildId: guild.id },
    data: { channelId, messageId },
  });
}

function postableChannel(
  guild: Guild,
  config: Config
): GuildTextBasedChannel | null {
  const channel = config.get("counterChannel");
  if (!channel) {
    return null;
  }
  if (!channel.isSendable() || channel.isDMBased()) {
    logger.warn(
      `Counter channel not usable | reason = not sendable | guildId = ${guild.id} | channelId = ${channel.id}`
    );
    return null;
  }
  const required = [
    PermissionFlagsBits.ViewChannel,
    channel.isThread()
      ? PermissionFlagsBits.SendMessagesInThreads
      : PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
  ];
  const me = guild.members.me;
  if (me && !channel.permissionsFor(me).has(required)) {
    logger.warn(
      `Counter channel not usable | reason = missing permissions | guildId = ${guild.id} | channelId = ${channel.id}`
    );
    return null;
  }
  return channel;
}

/** The message counting the members caught, kept up to date per guild. */
export class CounterService implements Service {
  private readonly queue = new KeyedQueue();
  private readonly pending = new Map<string, number>();
  private readonly scheduled = new Set<string>();

  private async flush(guild: Guild, config: Config): Promise<void> {
    this.scheduled.delete(guild.id);
    const catches = this.pending.get(guild.id) ?? 0;
    if (catches === 0) {
      return;
    }
    const lastAt = new Date();
    const counter = await prisma.honeypotCounter.upsert({
      where: { guildId: guild.id },
      create: { guildId: guild.id, count: catches, lastAt },
      update: { count: { increment: catches }, lastAt },
    });
    const left = (this.pending.get(guild.id) ?? 0) - catches;
    if (left > 0) {
      this.pending.set(guild.id, left);
    } else {
      this.pending.delete(guild.id);
    }
    const channel = postableChannel(guild, config);
    if (!channel) {
      if (
        counter.messageId &&
        counter.channelId !== config.get("counterChannel")?.id
      ) {
        await removeStale(guild, counter);
        await saveMessage(guild, null, null);
      }
      return;
    }
    const messageId = await postCounter(
      channel,
      counter,
      counterEmbed(config.t, counter.count, lastAt)
    );
    if (messageId === counter.messageId && channel.id === counter.channelId) {
      return;
    }
    try {
      await saveMessage(guild, channel.id, messageId);
    } catch (error) {
      await channel.messages.delete(messageId).catch(() => undefined);
      throw error;
    }
    if (counter.channelId !== channel.id) {
      await removeStale(guild, counter);
    }
  }

  recordCatch(guild: Guild, config: Config): Promise<void> {
    this.pending.set(guild.id, (this.pending.get(guild.id) ?? 0) + 1);
    if (this.scheduled.has(guild.id)) {
      return Promise.resolve();
    }
    this.scheduled.add(guild.id);
    return this.queue
      .run(guild.id, () => this.flush(guild, config))
      .catch((error: unknown) => {
        logger.warn(
          { err: error, guildId: guild.id },
          "Honeypot counter could not be updated"
        );
      });
  }
}

export default declareService(new CounterService());
