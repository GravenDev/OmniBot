import type { Image } from "@napi-rs/canvas";
import { ChannelType, type Guild, type GuildBasedChannel } from "discord.js";
import type { Player } from "#lib/discord/players.js";
import { formatPercentage } from "#lib/text/format.js";
import type { TFunction } from "#lib/text/i18n.js";
import {
  type BoxNote,
  type ChannelEntry,
  type MemberEntry,
  type NotedBox,
  type ReactionEntry,
  renderReportCard,
} from "#modules/server-stats/rendering/report-card.js";
import { DAY_MS, dayOf, TIMEZONE } from "./day.js";
import { customEmojiId } from "./emoji.js";
import type { Insights, Metric } from "./insights.js";
import type { DailyStats, Ranked } from "./services/store.service.js";

// The icons Discord shows before each kind of channel; threads are counted in
// their parent, which is why forums and media channels can rank.
const CHANNEL_ICONS: Partial<Record<ChannelType, string>> = {
  [ChannelType.GuildVoice]: "🔊",
  [ChannelType.GuildStageVoice]: "🎙️",
  [ChannelType.GuildAnnouncement]: "📢",
  [ChannelType.GuildForum]: "💬",
  [ChannelType.GuildMedia]: "🖼️",
};

function channelEntry(
  channel: GuildBasedChannel | undefined,
  count: number,
  deleted: string
): ChannelEntry {
  return {
    icon: (channel && CHANNEL_ICONS[channel.type]) ?? "#",
    name: channel?.name ?? deleted,
    count,
  };
}

export interface ReportContext {
  day: Date;
  // The last day of a report on several days, `day` otherwise.
  lastDay: Date;
  // Set when the last day is still going: the time it is counted up to.
  until: Date | null;
  insights: Insights;
  comparedDays: number;
  showTopMembers: boolean;
  t: TFunction;
  locale: string;
}

export interface Report {
  content: string;
  image: Buffer;
}

// What the report draws but Discord holds: read by the report-assets service.
export interface ReportAssets {
  icon: Image | null;
  // The image of each custom emoji, by its key.
  emojis: Map<string, Image | null>;
  // The names and avatars of the top members, null when they are not shown.
  players: Map<string, Player> | null;
}

function reactionEntry(
  { id, count }: Ranked,
  emojis: ReportAssets["emojis"]
): ReactionEntry {
  if (customEmojiId(id) === null) {
    return { text: id, image: null, count };
  }
  return { text: "?", image: emojis.get(id) ?? null, count };
}

function memberEntries(
  members: Ranked[],
  players: Map<string, Player>,
  unknown: string
): MemberEntry[] {
  return members.map(({ id, count }, index) => ({
    rank: index + 1,
    name: players.get(id)?.name ?? unknown,
    avatar: players.get(id)?.avatar ?? null,
    count,
  }));
}

function days(context: ReportContext): number {
  return (context.lastDay.getTime() - context.day.getTime()) / DAY_MS + 1;
}

function reportDate({ day, lastDay, locale }: ReportContext): string {
  if (lastDay.getTime() === day.getTime()) {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "full",
      timeZone: "UTC",
    }).format(day);
  }
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeZone: "UTC",
  }).formatRange(day, lastDay);
}

function subtitle(stats: DailyStats, context: ReportContext, date: string) {
  const { t, until } = context;
  const time = (at: Date) =>
    new Intl.DateTimeFormat(context.locale, {
      timeStyle: "short",
      timeZone: TIMEZONE,
    }).format(at);
  const count = days(context);
  return [
    date,
    count > 1 ? t("report.days", { count }) : undefined,
    dayOf(stats.startedAt).getTime() === context.day.getTime()
      ? t("report.since", { time: time(stats.startedAt) })
      : undefined,
    until ? t("report.until", { time: time(until) }) : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
}

function notes(
  stats: DailyStats,
  complete: boolean,
  { insights, comparedDays, t, locale }: ReportContext
): Record<NotedBox, BoxNote> {
  const note = (
    metric: Metric,
    { trend = true, extra }: { trend?: boolean; extra?: string } = {}
  ): BoxNote => {
    const { change, record } = insights[metric];
    const percent = change === null ? 0 : Math.round(change * 100);
    const subtexts = [
      extra,
      record ? t("report.record", { count: comparedDays }) : undefined,
    ].filter((text) => text !== undefined);
    return {
      trend:
        trend && percent !== 0
          ? {
              text: t("report.trend", {
                change: `${percent > 0 ? "+" : ""}${formatPercentage(percent, locale)}`,
              }),
              direction: percent > 0 ? "up" : "down",
            }
          : undefined,
      subtext: subtexts.length > 0 ? subtexts.join(" · ") : undefined,
      record,
    };
  };
  return {
    joins: note("joins", {
      trend: false,
      ...(complete && stats.joins > 0
        ? {
            extra: t("report.activeNewcomers", {
              count: Math.min(stats.activeNewcomers, stats.joins),
            }),
          }
        : {}),
    }),
    messages: note("messages"),
    activeMembers: note("activeMembers"),
    reactions: note("reactions"),
  };
}

export async function renderReport(
  guild: Guild,
  stats: DailyStats,
  context: ReportContext,
  { icon, emojis, players }: ReportAssets
): Promise<Report> {
  const { t, locale } = context;
  const date = reportDate(context);
  const complete =
    stats.hours.reduce((sum, count) => sum + count, 0) === stats.messages;

  const topReactions = stats.topReactions.map((entry) =>
    reactionEntry(entry, emojis)
  );
  const topMembers =
    context.showTopMembers && players
      ? memberEntries(stats.topMembers, players, t("report.unknownMember"))
      : null;

  const image = await renderReportCard(
    {
      icon,
      memberCount: guild.memberCount,
      joins: stats.joins,
      leaves: stats.leaves,
      messages: stats.messages,
      activeMembers: stats.activeMembers,
      activeChannels: stats.activeChannels,
      reactions: stats.reactions,
      topChannels: stats.topChannels.map(({ id, count }) =>
        channelEntry(
          guild.channels.cache.get(id),
          count,
          t("report.deletedChannel")
        )
      ),
      topReactions,
      topMembers,
      hours: complete ? stats.hours : stats.hours.map(() => 0),
      notes: notes(stats, complete, context),
    },
    {
      locale,
      title: t("report.title"),
      subtitle: subtitle(stats, context, date),
      memberCount: t("report.memberCount"),
      joins: t("report.joins"),
      leaves: t("report.leaves"),
      messages: t("report.messages"),
      activeMembers: t("report.activeMembers"),
      reactions: t("report.reactions"),
      topChannels: (count) => t("report.topChannels", { count }),
      hours: t(days(context) > 1 ? "report.hoursCombined" : "report.hours"),
      peak: (hour) => t("report.peak", { hour }),
      hour: (hour) => t("report.hour", { hour }),
      topReactions: t("report.topReactions"),
      topMembers: t("report.topMembers"),
      rank: t("report.rank"),
      member: t("report.member"),
      messagesHeader: t("report.messagesHeader"),
    }
  );
  return { content: t("report.message", { date }), image };
}
