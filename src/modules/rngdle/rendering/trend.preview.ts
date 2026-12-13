import { previewT, type Previews } from "#lib/images/preview.js";
import { DAY_MS } from "#modules/rngdle/days.js";
import fr from "#modules/rngdle/i18n/fr.json" with { type: "json" };
import { monthsBetween } from "#modules/rngdle/periods.js";
import {
  TIERS,
  type Tier,
  type TierOrError,
} from "#modules/rngdle/scoring/score-table.js";
import { trendLabels } from "./labels.js";
import { renderTrend, type TrendBestRoll, type TrendRoll } from "./trend.js";

const t = await previewT("rngdle", fr);
const NOW = new Date(Date.UTC(2026, 11, 13, 9, 41));
const formatDate = new Intl.DateTimeFormat("fr", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

// The placement each tier starts at, the highest first.
const TIER_FLOORS: [Tier, number][] = [
  ["MYTHIC", 99],
  ["ANOMALY", 95],
  ["EPIC", 90],
  ["RARE", 75],
  ["UNCOMMON", 50],
  ["COMMON", 1],
  ["TRASH", 0],
];

function tierOf(percent: number): Tier {
  return TIER_FLOORS.find(([, floor]) => percent >= floor)![0];
}

// A made-up score for a placement: about 3 000 EP at the median, far more
// in the last percent.
function scoreOf(percent: number): number {
  return Math.round(3_000 * 50 ** ((percent - 50) / 49));
}

function percentOf(score: number): number {
  return Math.max(0, 50 + (49 * Math.log(score / 3_000)) / Math.log(50));
}

// A fixed sequence standing in for luck, the same on every run; a `form`
// below 1 lifts every placement, above 1 lowers it.
function placements(count: number, seed: number, form: number): number[] {
  let state = seed;
  return Array.from({ length: count }, () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return Math.min(99.9, 100 * (state / 2 ** 31) ** form);
  });
}

function rollView(roll: TrendRoll, number: number): TrendBestRoll {
  return {
    number,
    score: scoreOf(roll.percent),
    tier: roll.tier,
    dateText: formatDate.format(roll.rolledAt),
  };
}

function render(
  days: number,
  {
    seed = 7,
    form = 1,
    change = null as number | null,
    username = "Kalimba",
    played = days,
  } = {}
) {
  const from = new Date(
    Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate()) -
      (days - 1) * DAY_MS
  );
  // The member played the last `played` days, missing one now and then.
  const rolls: TrendRoll[] = placements(days, seed, form)
    .map((percent, day) => ({
      rolledAt: new Date(from.getTime() + day * DAY_MS + 9 * 3_600_000),
      percent,
      tier: tierOf(percent) as TierOrError,
    }))
    .filter((_, day) => day >= days - played && day % 9 !== 4);
  const best = rolls.reduce((a, b) => (b.percent > a.percent ? b : a));
  const worst = rolls.reduce((a, b) => (b.percent < a.percent ? b : a));
  const averageScore = Math.round(
    rolls.reduce((sum, roll) => sum + scoreOf(roll.percent), 0) / rolls.length
  );
  const averagePercent =
    rolls.reduce((sum, roll) => sum + roll.percent, 0) / rolls.length;
  const tierCounts = Object.fromEntries(
    TIERS.map((tier) => [tier, rolls.filter((r) => r.tier === tier).length])
  ) as Record<Tier, number>;
  return renderTrend(
    {
      username,
      avatar: null,
      from,
      days,
      months: monthsBetween("fr", from, new Date(NOW.getTime() + DAY_MS)),
      rolls,
      best: rollView(best, 731_204),
      worst: rollView(worst, 48_215),
      averageScore,
      averageTier: tierOf(percentOf(averageScore)),
      averagePercent,
      upperHalf: rolls.filter((roll) => roll.percent > 50).length,
      change,
      tierCounts,
    },
    trendLabels(t, "fr", { days, from, now: NOW })
  );
}

export default {
  // A newcomer: two days of rolls out of thirty, no period to compare with.
  "newcomer-30-days": () => render(30, { played: 2 }),
  "30-days-up": () => render(30, { seed: 3, form: 0.7, change: 42 }),
  "90-days-down": () => render(90, { seed: 5, form: 1.3, change: -18.6 }),
  // A year: thin bars, the average over 30 rolls, a long emoji name.
  "365-days": () =>
    render(365, {
      seed: 11,
      change: 3.2,
      username: "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
    }),
} satisfies Previews;
