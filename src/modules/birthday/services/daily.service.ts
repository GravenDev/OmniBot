import {
  AttachmentBuilder,
  type Client,
  type Collection,
  type Guild,
  type GuildMember,
  type SendableChannels,
} from "discord.js";
import configService from "#core/config/services/config.service.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import mentionService from "#core/pings/services/mention.service.js";
import { logGuildFailure } from "#lib/discord/errors.js";
import { allMembers } from "#lib/discord/guild-members.js";
import { renderCelebrationImage } from "#lib/images/celebration-card.js";
import { celebrationMessage, postCard } from "#lib/images/post-card.js";
import type { ConfigProvider } from "#lib/module/config.js";
import type { Module } from "#lib/module/module.js";
import { declareService, type Service } from "#lib/module/service.js";
import { forEachGuild } from "#lib/runtime/guild-loop.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { dueDay, localTime, type CalendarDay } from "#lib/time/calendar.js";
import {
  announcedCelebrants,
  birthdayCard,
  plainMessage,
  cardMessages,
  pickGuildMessage,
  wishMessages,
  type WishMessage,
} from "#modules/birthday/announcements.js";
import type { BirthdayConfigSchema } from "#modules/birthday/birthday.config.js";
import birthdayService from "./birthday.service.js";
import calendarService from "./calendar.service.js";
import portraitsService from "./portraits.service.js";

const logger = loggerMaker("birthday");

type Config = ConfigProvider<BirthdayConfigSchema>;

/** Today's card. */
async function drawCard(
  config: Config,
  celebrants: GuildMember[],
  template: string | null,
  today: CalendarDay
): Promise<AttachmentBuilder> {
  const guild = celebrants[0]!.guild;
  const { card, alt } = birthdayCard(
    config.t,
    config.locale,
    celebrants.map((member) => member.displayName),
    template &&
      plainMessage(
        template,
        {
          user: (id) => guild.members.cache.get(id)?.displayName,
          role: (id) => guild.roles.cache.get(id)?.name,
          channel: (id) => guild.channels.cache.get(id)?.name,
        },
        config.locale
      ),
    today
  );
  const avatars = await portraitsService.ofMembers(celebrants);
  const image = await renderCelebrationImage(
    { ...card, avatars },
    { loop: config.get("loopCard") }
  );
  return new AttachmentBuilder(image.data, {
    name: `birthday.${image.extension}`,
    description: alt,
  });
}

/**
 * Posts today's card, with the mentions in its text. The plain text wish
 * goes instead when the card cannot be drawn or Discord refuses it (no
 * permission to attach files, say), so that the birthdays are still wished.
 * Too many members for one message: the mentions follow in more messages,
 * only the first carrying the card.
 */
async function sendWishes(
  config: Config,
  guildId: string,
  channel: SendableChannels,
  celebrants: GuildMember[],
  today: CalendarDay
): Promise<void> {
  const userIds = celebrants.map((member) => member.id);
  const template = pickGuildMessage(config.get("messages") ?? []);
  const mentionable = await mentionService.mentionable(guildId, userIds);
  // Each message allows the mentions of its own members only: Discord
  // refuses a message allowing more than 100, whatever its content.
  const allowedMentions = (message: WishMessage) => ({
    users: mentionable.filter((userId) => message.userIds.includes(userId)),
  });
  // The heading, the card full width, then the mentions: a birthday the
  // member registered, so they notify.
  const [first, ...others] = cardMessages(config.locale, userIds);
  const posted = await postCard(
    logger,
    `the birthdays | guildId = ${guildId}`,
    () => drawCard(config, celebrants, template, today),
    (card) =>
      channel.send({
        ...celebrationMessage({
          heading: config.t("announce.heading"),
          card,
          text: first!.content,
        }),
        allowedMentions: allowedMentions(first!),
      })
  );
  if (posted) {
    for (const message of others) {
      await channel.send({
        ...celebrationMessage({ text: message.content }),
        allowedMentions: allowedMentions(message),
      });
    }
    return;
  }
  for (const message of wishMessages(
    config.t,
    config.locale,
    template,
    userIds
  )) {
    await channel.send({
      content: message.content,
      allowedMentions: allowedMentions(message),
    });
  }
}

/**
 * Gives the role to the members celebrating today and takes it from the
 * others, member by member: one refusal does not stop the rest.
 */
async function updateRole(
  guildId: string,
  config: Config,
  members: Collection<string, GuildMember>,
  celebrating: string[]
): Promise<void> {
  const role = config.get("role");
  if (!role) {
    return;
  }
  const keep = new Set(celebrating);
  const changes = [
    ...[...role.members.values()]
      .filter((member) => !keep.has(member.id))
      .map((member) => () => member.roles.remove(role)),
    ...celebrating
      .map((userId) => members.get(userId))
      .filter((member) => member && !member.roles.cache.has(role.id))
      .map((member) => () => member!.roles.add(role)),
  ];
  for (const change of changes) {
    await change().catch((err: unknown) =>
      logGuildFailure(
        logger,
        err,
        `Failed to update the birthday role | guildId = ${guildId}`
      )
    );
  }
}

async function announceBirthdays(
  guild: Guild,
  config: Config,
  members: Collection<string, GuildMember>,
  today: CalendarDay
): Promise<void> {
  // Members missing from the list are only left out: it may be incomplete,
  // and the `sweep-departures` maintenance task deletes the departed ones.
  const entries = await birthdayService.list(guild.id);
  const announced = announcedCelebrants(
    entries.filter((entry) => members.has(entry.userId)),
    today
  );
  await updateRole(guild.id, config, members, announced);
  const channel = config.get("channel");
  if (announced.length === 0) {
    logger.debug(
      `No birthday to announce | guildId = ${guild.id} | entries = ${entries.length}`
    );
    return;
  }
  if (!channel?.isSendable()) {
    logger[channel ? "warn" : "debug"](
      `Birthday wishes skipped | reason = ${channel ? "channel not sendable" : "no channel"} | guildId = ${guild.id} | count = ${announced.length}`
    );
    return;
  }
  await sendWishes(
    config,
    guild.id,
    channel,
    announced.map((userId) => members.get(userId)!),
    today
  );
  logger.info(
    `Birthday wishes posted | guildId = ${guild.id} | channelId = ${channel.id} | count = ${announced.length}`
  );
}

class DailyService implements Service {
  /**
   * Posts the day's birthdays once the guild's announcement hour is reached, at
   * most once per guild-local day. A day missed while the bot was down is not
   * caught up the next day.
   */
  async runGuildDay(
    client: Client<true>,
    module: Module<BirthdayConfigSchema>,
    guildId: string,
    now: Date
  ): Promise<void> {
    const config = await configService.getConfigForModuleIn(module, guildId);
    const { lastDay } = await birthdayService.getState(guildId);
    const day = dueDay(
      now,
      config.get("timeZone"),
      config.get("hour"),
      lastDay
    );
    if (day === null) {
      return;
    }

    // Fetched before the day is claimed: when Discord does not answer, the
    // next hour tries again instead of losing the day.
    const guild = await client.guilds.fetch(guildId);
    const members = await allMembers(guild);
    if (!(await birthdayService.claimDay(guildId, day))) {
      return;
    }
    const today = localTime(now, config.get("timeZone"));
    await announceBirthdays(guild, config, members, today).catch(
      (err: unknown) =>
        logGuildFailure(
          logger,
          err,
          `Failed to announce the birthdays | guildId = ${guildId}`
        )
    );
    // After the wishes, and on its own: a calendar is not worth losing them.
    await calendarService
      .postMonthly(guildId, config, members, today)
      .catch((err: unknown) =>
        logGuildFailure(
          logger,
          err,
          `Failed to post the birthday calendar | guildId = ${guildId}`
        )
      );
    logger.info(`Day announced | guildId = ${guildId} | day = ${day}`);
  }

  async runAllGuildDays(
    client: Client<true>,
    module: Module<BirthdayConfigSchema>,
    now = new Date()
  ): Promise<void> {
    await forEachGuild(
      client,
      await moduleService.getActivatedGuildIds(module.id),
      (guild) => this.runGuildDay(client, module, guild.id, now),
      { action: "run the day", logger }
    );
  }
}

export default declareService(new DailyService());
