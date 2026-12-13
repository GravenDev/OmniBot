import { previewT, type Previews } from "#lib/images/preview.js";
import fr from "#modules/rngdle/i18n/fr.json" with { type: "json" };
import { ScoreTable } from "#modules/rngdle/scoring/score-table.js";
import type { StoredRoll } from "#modules/rngdle/services/store.service.js";
import {
  computeHighlights,
  rollCardData,
  rollCardLabels,
  type CardRoll,
  type CardSource,
} from "#modules/rngdle/share-cards.js";
import { renderRollCard, type CardBadge } from "./roll-card.js";

const t = await previewT("rngdle", fr);
const ROLLED_AT = new Date(Date.UTC(2026, 11, 13, 9, 41));

// A made-up score table: a score for every half percent, read on a log scale
// between a few placements.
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
const table = new ScoreTable(
  Object.fromEntries(
    Array.from({ length: 200 }, (_, step) => {
      const percent = step / 2;
      const upper = SCALE.findIndex(([at]) => at > percent);
      const [toPercent, toScore] = SCALE[upper]!;
      const [fromPercent, fromScore] = SCALE[upper - 1]!;
      const ratio = (percent - fromPercent) / (toPercent - fromPercent);
      return [
        String(Math.round(fromScore * (toScore / fromScore) ** ratio)),
        percent,
      ];
    })
  )
);

// Badges as the calculator lists them: emoji, rarity, EP and probability.
const BADGES: CardBadge[] = [
  {
    emoji: "🏰",
    label: "Contiguous Full House",
    tier: "RARE",
    ep: 30_111,
    probability: 0.3321,
  },
  {
    emoji: "👨‍👩‍👧‍👦",
    label: "Contiguous Two Pair",
    tier: "UNCOMMON",
    ep: 4_120,
    probability: 4.87,
  },
  {
    emoji: "➖",
    label: "Contiguous Trips",
    tier: "UNCOMMON",
    ep: 2_950,
    probability: 7.1,
  },
  {
    emoji: "🪞",
    label: "Palindrome",
    tier: "EPIC",
    ep: 61_000,
    probability: 0.1,
  },
  {
    emoji: "🔢🔢",
    label: "Ascending Run of Five Digits in a Row",
    tier: "ANOMALY",
    ep: 250_400,
    probability: 0.012,
  },
  {
    emoji: "🎯",
    label: "Round Number",
    tier: "COMMON",
    ep: 0,
    probability: 12.5,
  },
  {
    emoji: "7️⃣",
    label: "Lucky Seven",
    tier: "COMMON",
    ep: 310,
    probability: 31,
  },
  {
    emoji: "🐉",
    label: "Dragon",
    tier: "MYTHIC",
    ep: 1_250_000,
    probability: 0.0004,
  },
];

// Thirty badges, more than the 24 the card lists.
const MANY_BADGES: CardBadge[] = Array.from(
  { length: 30 },
  (_, index) => BADGES[index % BADGES.length]!
);

function stored(score: number, userId = "me", day = 12): StoredRoll {
  return {
    userId,
    number: score % 1_000_000,
    score,
    badgeCount: 3,
    rolledAt: new Date(Date.UTC(2026, 11, day)),
  };
}

// The member's earlier rolls and the others' of the day, for the pills.
const PREVIOUS = [1_480, 3_150, 9_420, 870, 4_310, 15_230].map((score, index) =>
  stored(score, "me", 6 + index)
);
const TODAY = [41_731, 2_404, 640, 30_550].map((score, index) =>
  stored(score, `other-${index}`, 13)
);

interface Sample {
  name?: string;
  number?: number;
  score?: number;
  source?: CardSource;
  badges?: CardBadge[];
  badgeCount?: number;
  previous?: StoredRoll[];
  today?: StoredRoll[];
}

function render({
  name = "Kalimba",
  number = 111_883,
  score = 41_731,
  source = "linked",
  badges = BADGES.slice(0, 3),
  badgeCount = badges.length,
  previous = [],
  today = [],
}: Sample) {
  const roll: CardRoll = {
    userId: "me",
    number,
    score,
    badgeCount,
    rolledAt: ROLLED_AT,
  };
  return renderRollCard(
    rollCardData(t, "fr", {
      roll,
      shared: null,
      source,
      table,
      player: { name, avatar: null },
      badges,
      badgeCount,
      highlights: computeHighlights(t, roll, previous, today, "fr"),
    }),
    rollCardLabels(t, "fr", badgeCount)
  );
}

export default {
  // Pasted, the calculator silent: only the number of badges is known.
  "pasted-no-badges": () =>
    render({
      source: "pasted",
      number: 86,
      score: 1_480,
      badges: [],
      badgeCount: 3,
    }),
  // A roll without a single badge: no badges panel, no pills.
  "no-badge": () =>
    render({ source: "calculator", score: 12, badges: [], badgeCount: 0 }),
  typical: () => render({ previous: PREVIOUS, today: TODAY }),
  // Every pill: personal best, first of the day, above the average.
  "mythic-all-highlights": () =>
    render({
      name: "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
      number: 999_983,
      score: 101_511_610,
      badges: BADGES,
      previous: PREVIOUS,
      today: TODAY,
    }),
  // More badges than the card lists: the rest summed up below them.
  "many-badges": () =>
    render({
      number: 123_321,
      score: 2_404_118,
      badges: MANY_BADGES,
      today: TODAY,
    }),
  // Pasted with three badges listed and « +13 more »: no EP, no odds.
  "pasted-hidden-badges": () =>
    render({
      source: "pasted",
      badges: BADGES.slice(0, 3).map((badge) => ({
        ...badge,
        ep: null,
        probability: null,
      })),
      badgeCount: 16,
    }),
} satisfies Previews;
