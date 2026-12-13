import { previewT, type Previews } from "#lib/images/preview.js";
import fr from "#modules/rngdle/i18n/fr.json" with { type: "json" };
import type { TierOrError } from "#modules/rngdle/scoring/score-table.js";
import { rankingIndex } from "#modules/rngdle/scoring/stats.js";
import { dailyLeaderboardLabels, overallLeaderboardLabels } from "./labels.js";
import {
  renderDailyLeaderboard,
  renderOverallLeaderboard,
  type BestRollRow,
  type DailyLeaderboardData,
  type DailyRow,
  type RankingRow,
} from "./leaderboards.js";

const t = await previewT("rngdle", fr);
const dailyLabels = dailyLeaderboardLabels(t, "fr");
const overallLabels = overallLeaderboardLabels(t, "fr");

// Made-up players, the best first: no member is real, no avatar is fetched.
const NAMES = [
  "Toasty Cat",
  "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
  "Lolo",
  "Nyx",
  "Bérénice",
  "kévin_du_92",
  "Une personne au pseudo vraiment très très long",
  "Mega",
  "Pierrot",
  "Zoé 🌙",
  "Arthur",
  "Mélusine",
  "dev404",
  "Sacha",
  "Hugo",
  "Inès",
  "Raphaël",
  "Moi",
  "Léna",
  "Yanis",
  "Clara",
  "Gaspard",
  "Lou",
  "Timothée",
  "Ambre",
];

function tierOf(percent: number): TierOrError {
  if (percent >= 99) return "MYTHIC";
  if (percent >= 95) return "ANOMALY";
  if (percent >= 90) return "EPIC";
  if (percent >= 75) return "RARE";
  if (percent >= 50) return "UNCOMMON";
  if (percent >= 1) return "COMMON";
  return "TRASH";
}

// Made-up scores at a few placements, read between them on a log scale.
const SCALE: [number, number][] = [
  [0, 1],
  [1, 50],
  [50, 3_000],
  [75, 9_000],
  [90, 25_000],
  [95, 40_000],
  [99, 150_000],
  [100, 5_000_000],
];

function scoreAt(percent: number): number {
  const upper = SCALE.findIndex(([at]) => at >= percent);
  const [toPercent, toScore] = SCALE[Math.max(upper, 1)]!;
  const [fromPercent, fromScore] = SCALE[Math.max(upper, 1) - 1]!;
  const ratio = (percent - fromPercent) / (toPercent - fromPercent);
  return Math.round(fromScore * (toScore / fromScore) ** ratio);
}

function scoreTier(score: number): TierOrError {
  const floor = SCALE.findLast(([, at]) => at <= score);
  return tierOf(floor?.[0] ?? 0);
}

// One roll per player, from a mythic down to a trash; every fourth player
// did better than the day before, a few are new.
const dailyRows: DailyRow[] = NAMES.map((name, index) => {
  const percent = Math.max(0.4, 99.7 - index * 4.2);
  const score = scoreAt(percent);
  return {
    rank: index + 1,
    name,
    avatar: null,
    number: (index * 79_993 + 131_081) % 1_000_000,
    score,
    percent,
    tier: tierOf(percent),
    delta:
      index % 7 === 3
        ? null
        : Math.round(score * (index % 4 === 0 ? 0.35 : -0.6)),
  };
});

function daily(rows: DailyRow[]): DailyLeaderboardData {
  const last = rows.at(-1)!;
  const average = Math.round(
    rows.reduce((sum, row) => sum + row.score, 0) / rows.length
  );
  return {
    icon: null,
    subtitle: t("leaderboard.subtitle", { date: "samedi 13 décembre 2026" }),
    rows,
    average: {
      score: average,
      tier: scoreTier(average),
      rolls: rows.length,
      previous: 61_250,
    },
    players: { count: rows.length, previous: 9 },
    worst: {
      name: last.name,
      avatar: null,
      score: last.score,
      percent: last.percent,
    },
  };
}

const ranking: RankingRow[] = NAMES.map((name, index) => {
  const rolls = 412 - ((index * 37) % 300);
  const total = Math.round(98_000_000 / (index + 2) ** 2);
  return {
    rank: index + 1,
    name,
    avatar: null,
    rolls,
    total,
    index: rankingIndex(total, rolls),
  };
});

const bestRolls: BestRollRow[] = dailyRows.map((row) => ({
  rank: row.rank,
  name: row.name,
  avatar: null,
  number: row.number,
  score: row.score,
  tier: row.tier,
}));

function overall(page: number, caller?: RankingRow) {
  const start = (page - 1) * 10;
  return renderOverallLeaderboard(
    {
      icon: null,
      subtitle: t("overall.subtitle.all"),
      players: NAMES.length,
      rolls: ranking.reduce((sum, row) => sum + row.rolls, 0),
      average: { score: 19_342, tier: scoreTier(19_342) },
      ranking: ranking.slice(start, start + 10),
      caller,
      bestRolls: bestRolls.slice(start, start + 10),
    },
    overallLabels
  );
}

export default {
  // The first roll of the day: no day before to compare with, no worst roll.
  "daily-one-roll": () =>
    renderDailyLeaderboard(
      {
        ...daily(dailyRows.slice(0, 1)),
        average: {
          score: dailyRows[0]!.score,
          tier: "MYTHIC",
          rolls: 1,
          previous: null,
        },
        players: { count: 1, previous: null },
        worst: null,
      },
      dailyLabels
    ),
  "daily-typical": () =>
    renderDailyLeaderboard(daily(dailyRows.slice(0, 8)), dailyLabels),
  // The longest the card gets: 25 rolls, the long names among them.
  "daily-full": () => renderDailyLeaderboard(daily(dailyRows), dailyLabels),
  "overall-empty-period": () =>
    renderOverallLeaderboard(
      {
        icon: null,
        subtitle: t("overall.subtitle.month", { month: "décembre 2026" }),
        players: 0,
        rolls: 0,
        average: { score: 0, tier: "TRASH" },
        ranking: [],
        bestRolls: [],
      },
      overallLabels
    ),
  "overall-page-1": () => overall(1, ranking[17]),
  // The caller is on the page shown: no extra row.
  "overall-page-2": () => overall(2),
  "overall-last-page": () => overall(3, ranking[17]),
} satisfies Previews;
