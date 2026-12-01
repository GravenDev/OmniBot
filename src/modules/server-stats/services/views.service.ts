import type { Guild } from "discord.js";
import { declareService, type Service } from "#lib/module/service.js";
import type { TFunction } from "#lib/text/i18n.js";
import { dayOf, RETENTION_DAYS } from "#modules/server-stats/day.js";
import {
  compare,
  NO_INSIGHTS,
  previousDays,
} from "#modules/server-stats/insights.js";
import type { Selection } from "#modules/server-stats/period.js";
import {
  renderReport,
  type Report,
  type ReportContext,
} from "#modules/server-stats/report.js";
import reportAssets from "./report-assets.service.js";
import store, {
  TOP_SIZE,
  type DailyStats,
  type Totals,
} from "./store.service.js";

export interface ViewOptions {
  now: Date;
  channelShown: (channelId: string) => boolean;
  showTopMembers: boolean;
  t: TFunction;
  locale: string;
}

async function comparison(
  guildId: string,
  day: Date,
  stats: DailyStats
): Promise<Pick<ReportContext, "insights" | "comparedDays">> {
  const days = previousDays(day, stats.startedAt, RETENTION_DAYS);
  const history =
    days.length > 0
      ? await store.history(guildId, days.at(-1)!, days[0]!)
      : new Map<number, Totals>();
  const previous = days.flatMap((previousDay) => {
    const totals = history.get(previousDay.getTime());
    return totals ? [totals] : [];
  });
  return { insights: compare(stats, previous), comparedDays: previous.length };
}

class ViewsService implements Service {
  // The report of one day, or of several added up. Only a past day is compared
  // with the days before it: the live counters of a day still going would be
  // set against whole days, and the sums of several days against single ones.
  async statsReport(
    guild: Guild,
    { from, to }: Selection,
    { now, channelShown, showTopMembers, t, locale }: ViewOptions
  ): Promise<Report | null> {
    const single = from.getTime() === to.getTime();
    const counted = single
      ? await store.dailyStats(guild.id, from)
      : await store.periodStats(guild.id, from, to);
    if (!counted) {
      return null;
    }
    // Their messages stay in the totals; only their names are left out.
    const stats = {
      ...counted,
      topChannels: counted.topChannels
        .filter((channel) => channelShown(channel.id))
        .slice(0, TOP_SIZE),
    };
    const going = to.getTime() === dayOf(now).getTime();
    const context: ReportContext = {
      day: from,
      lastDay: to,
      until: going ? now : null,
      ...(single && !going
        ? await comparison(guild.id, from, stats)
        : { insights: NO_INSIGHTS, comparedDays: 0 }),
      showTopMembers,
      t,
      locale,
    };
    return renderReport(
      guild,
      stats,
      context,
      await reportAssets.fetch(guild, stats, showTopMembers)
    );
  }
}

export default declareService(new ViewsService());
