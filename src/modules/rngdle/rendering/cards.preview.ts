import { previewT, type Previews } from "#lib/images/preview.js";
import en from "#modules/rngdle/i18n/en.json" with { type: "json" };
import fr from "#modules/rngdle/i18n/fr.json" with { type: "json" };
import type { Tier } from "#modules/rngdle/scoring/score-table.js";
import {
  renderProfile,
  renderServerStats,
  type ProfileImageData,
  type ServerStatsImageData,
} from "./cards.js";
import { profileLabels, serverStatsLabels } from "./labels.js";

const t = await previewT("rngdle", fr);
// English groups digits with commas: the widest numbers.
const tEn = await previewT("rngdle", en, "en");

const NO_ROLLS: Record<Tier, number> = {
  MYTHIC: 0,
  ANOMALY: 0,
  EPIC: 0,
  RARE: 0,
  UNCOMMON: 0,
  COMMON: 0,
  TRASH: 0,
};

// Made-up players: no member is real, no avatar is fetched.
const regular: ProfileImageData = {
  username: "Kalimba",
  avatar: null,
  serverRank: 3,
  totalPlayers: 12,
  best: { number: 720_491, score: 34_210, tier: "EPIC", dateText: "3 oct." },
  worst: { number: 18_402, score: 12, tier: "TRASH", dateText: "21 août" },
  totalRolls: 96,
  averageScore: 5_420,
  averageTier: "UNCOMMON",
  maxBadges: 5,
  totalScore: 520_320,
  currentStreak: 12,
  bestStreak: 31,
  // Close to the odds, with one tier above and one below what they predict.
  tierCounts: {
    MYTHIC: 0,
    ANOMALY: 2,
    EPIC: 6,
    RARE: 13,
    UNCOMMON: 25,
    COMMON: 49,
    TRASH: 1,
  },
};

const newcomer: ProfileImageData = {
  username: "Zoé 🌙",
  avatar: null,
  serverRank: 12,
  totalPlayers: 12,
  best: { number: 402_117, score: 1_480, tier: "COMMON", dateText: "13 déc." },
  worst: { number: 402_117, score: 1_480, tier: "COMMON", dateText: "13 déc." },
  totalRolls: 1,
  averageScore: 1_480,
  averageTier: "COMMON",
  maxBadges: 0,
  totalScore: 1_480,
  currentStreak: 1,
  bestStreak: 1,
  tierCounts: { ...NO_ROLLS, COMMON: 1 },
};

// A veteran with a long emoji name, huge numbers and a lucky streak of rare
// tiers: every bar of the breakdown is pushed to its end.
const veteran: ProfileImageData = {
  username: "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
  avatar: null,
  serverRank: 1,
  totalPlayers: 248,
  best: {
    number: 999_983,
    score: 98_765_432,
    tier: "MYTHIC",
    dateText: "29 févr.",
  },
  worst: { number: 9, score: 0, tier: "ERROR", dateText: "1 janv." },
  totalRolls: 1_461,
  averageScore: 14_678,
  averageTier: "RARE",
  maxBadges: 14,
  totalScore: 21_444_558,
  currentStreak: 1_204,
  bestStreak: 1_204,
  tierCounts: {
    MYTHIC: 41,
    ANOMALY: 97,
    EPIC: 121,
    RARE: 180,
    UNCOMMON: 301,
    COMMON: 712,
    TRASH: 9,
  },
};

const server: ServerStatsImageData = {
  icon: null,
  best: {
    number: 987_654,
    score: 4_200_000,
    tier: "MYTHIC",
    playerName: "Toasty Cat",
    avatar: null,
  },
  worst: {
    number: 12,
    score: 3,
    tier: "TRASH",
    playerName: "kévin_du_92",
    avatar: null,
  },
  totalRolls: 4_812,
  averageScore: 6_765,
  averageTier: "UNCOMMON",
  overallScore: 32_553_180,
  tierCounts: {
    MYTHIC: 51,
    ANOMALY: 190,
    EPIC: 236,
    RARE: 731,
    UNCOMMON: 1_198,
    COMMON: 2_360,
    TRASH: 46,
  },
  tierLeaders: {
    MYTHIC: [null, null, null],
    ANOMALY: [null, null, null],
    EPIC: [null, null, null],
    RARE: [null, null, null],
    UNCOMMON: [null, null, null],
    COMMON: [null, null, null],
    TRASH: [null, null, null],
  },
};

// The first day of a server: a few rolls, most tiers still empty, one leader
// at most per tier.
const firstDay: ServerStatsImageData = {
  icon: null,
  best: {
    number: 512_044,
    score: 15_230,
    tier: "RARE",
    playerName: "Nyx",
    avatar: null,
  },
  worst: {
    number: 77_310,
    score: 1_204,
    tier: "COMMON",
    playerName: "Bérénice",
    avatar: null,
  },
  totalRolls: 3,
  averageScore: 5_930,
  averageTier: "UNCOMMON",
  overallScore: 17_790,
  tierCounts: { ...NO_ROLLS, RARE: 1, UNCOMMON: 1, COMMON: 1 },
  tierLeaders: {
    MYTHIC: [],
    ANOMALY: [],
    EPIC: [],
    RARE: [null],
    UNCOMMON: [null],
    COMMON: [null],
    TRASH: [],
  },
};

export default {
  "profile-typical": () => renderProfile(regular, profileLabels(t, "fr")),
  "profile-one-roll": () => renderProfile(newcomer, profileLabels(t, "fr")),
  "profile-long-name": () => renderProfile(veteran, profileLabels(t, "fr")),
  "profile-english-long-name": () =>
    renderProfile(veteran, profileLabels(tEn, "en")),
  "server-typical": () => renderServerStats(server, serverStatsLabels(t, "fr")),
  "server-first-day": () =>
    renderServerStats(firstDay, serverStatsLabels(t, "fr")),
  "server-long-names": () =>
    renderServerStats(
      {
        ...server,
        best: { ...server.best, playerName: veteran.username },
        worst: {
          ...server.worst,
          score: -1,
          tier: "ERROR",
          playerName: "Une personne au pseudo vraiment très très long",
        },
        // A large server after years: seven-digit counts in the breakdown.
        totalRolls: 1_231_872,
        overallScore: 8_333_614_080,
        tierCounts: Object.fromEntries(
          Object.entries(server.tierCounts).map(([tier, count]) => [
            tier,
            count * 256,
          ])
        ) as Record<Tier, number>,
      },
      serverStatsLabels(t, "fr")
    ),
} satisfies Previews;
