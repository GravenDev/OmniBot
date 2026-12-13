import { previewT, type Previews } from "#lib/images/preview.js";
import fr from "#modules/rngdle/i18n/fr.json" with { type: "json" };
import type { TierOrError } from "#modules/rngdle/scoring/score-table.js";
import { renderHistory, type HistoryRow } from "./history.js";
import { historyLabels } from "./labels.js";

const t = await previewT("rngdle", fr);
const SIZE = 10;
const TIER_FLOORS: [TierOrError, number][] = [
  ["MYTHIC", 150_000],
  ["ANOMALY", 40_000],
  ["EPIC", 25_000],
  ["RARE", 9_000],
  ["UNCOMMON", 3_000],
  ["COMMON", 50],
];

// Made-up rolls, newest first: today then the days before.
const ROLLS: Omit<HistoryRow, "dateText" | "today">[] = [
  { number: 401_822, score: 4_310, percent: 61.5, tier: "UNCOMMON" },
  { number: 91_204, score: 870, percent: 34.2, tier: "COMMON" },
  { number: 775_013, score: 41_731, percent: 96.4, tier: "ANOMALY" },
  { number: 3_310, score: 2, percent: 0.4, tier: "TRASH" },
  { number: 660_291, score: 15_230, percent: 88.1, tier: "RARE" },
  { number: 120_544, score: 3_150, percent: 52.3, tier: "UNCOMMON" },
  { number: 25_011, score: 640, percent: 18.7, tier: "COMMON" },
  { number: 999_983, score: 2_404_118, percent: 99.6, tier: "MYTHIC" },
  { number: 589_002, score: 30_550, percent: 93.2, tier: "EPIC" },
  { number: 18_402, score: 1_480, percent: 41.0, tier: "COMMON" },
  { number: 271_280, score: 9_420, percent: 77.9, tier: "RARE" },
  { number: 47, score: -1, percent: 0, tier: "ERROR" },
];
const DAYS = [
  "sam. 13 déc.",
  "ven. 12 déc.",
  "jeu. 11 déc.",
  "mer. 10 déc.",
  "mar. 9 déc.",
  "lun. 8 déc.",
  "dim. 7 déc.",
  "sam. 6 déc.",
  "ven. 5 déc.",
  "jeu. 4 déc.",
  "mer. 3 déc.",
  "mar. 2 déc.",
];

const rows: HistoryRow[] = ROLLS.map((roll, index) => ({
  ...roll,
  dateText: index === 0 ? t("history.today") : DAYS[index]!,
  today: index === 0,
}));

// The tier of a score, on the scale of the rolls above.
function tierOf(score: number): TierOrError {
  const tier = TIER_FLOORS.find(([, floor]) => score >= floor);
  return tier ? tier[0] : "TRASH";
}

function render(
  shown: HistoryRow[],
  { page = 1, total = shown.length, username = "Kalimba" } = {}
) {
  const average =
    shown.reduce((sum, row) => sum + Math.max(row.score, 0), 0) / shown.length;
  return renderHistory(
    {
      username,
      avatar: null,
      rows: shown,
      averageScore: Math.round(average),
      averageTier: tierOf(average),
      averagePercent:
        shown.reduce((sum, row) => sum + row.percent, 0) / shown.length,
      upperHalf: shown.filter((row) => row.percent > 50).length,
      currentStreak: page === 1 ? shown.length : 0,
      bestStreak: 23,
    },
    historyLabels(t, "fr", { page, size: SIZE, total })
  );
}

export default {
  "one-roll": () => render(rows.slice(0, 1)),
  "three-rolls": () => render(rows.slice(0, 3)),
  full: () => render(rows.slice(0, SIZE), { total: 42 }),
  // A later page: a range in the subtitle, the error roll among the rows.
  "last-page": () => render(rows.slice(SIZE), { page: 5, total: 4 * SIZE + 2 }),
  "long-name": () =>
    render(rows.slice(0, SIZE), {
      total: 42,
      username: "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
    }),
} satisfies Previews;
