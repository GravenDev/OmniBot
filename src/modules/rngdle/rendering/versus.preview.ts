import { previewT, type Previews } from "#lib/images/preview.js";
import fr from "#modules/rngdle/i18n/fr.json" with { type: "json" };
import { versusLabels } from "./labels.js";
import {
  renderVersus,
  type VersusImageData,
  type VersusPlayer,
} from "./versus.js";

const t = await previewT("rngdle", fr);
const labels = versusLabels(t, "fr");

// Made-up players: no member is real, no avatar is fetched.
const veteran: VersusPlayer = {
  name: "Toasty Cat",
  avatar: null,
  totalScore: 5_896_320,
  totalRolls: 412,
  average: { score: 14_311, tier: "RARE" },
  best: { number: 999_983, score: 2_404_118, tier: "MYTHIC" },
  maxBadges: 9,
};

const regular: VersusPlayer = {
  name: "Kalimba",
  avatar: null,
  totalScore: 1_204_870,
  totalRolls: 188,
  average: { score: 6_409, tier: "UNCOMMON" },
  best: { number: 401_822, score: 41_731, tier: "ANOMALY" },
  maxBadges: 11,
};

// Linked today, no roll recorded yet.
const newcomer: VersusPlayer = {
  name: "Zoé 🌙",
  avatar: null,
  totalScore: 0,
  totalRolls: 0,
  average: null,
  best: null,
  maxBadges: null,
};

const longName: VersusPlayer = {
  ...veteran,
  name: "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
  totalScore: 21_444_558,
  totalRolls: 1_461,
  average: { score: 14_678, tier: "RARE" },
  best: { number: 7, score: 101_511_610, tier: "MYTHIC" },
};

const duel: VersusImageData = {
  left: veteran,
  right: regular,
  headToHead: { days: 172, left: 98, right: 66, ties: 8 },
  winners: {
    totalScore: "left",
    totalRolls: "left",
    averageScore: "left",
    bestRoll: "left",
    maxBadges: "right",
    headToHead: "left",
  },
};

export default {
  duel: () => renderVersus(duel, labels),
  // The right player has no roll: no average, best roll nor day in common.
  "no-common-day": () =>
    renderVersus(
      {
        left: regular,
        right: newcomer,
        headToHead: { days: 0, left: 0, right: 0, ties: 0 },
        winners: {
          totalScore: "left",
          totalRolls: "left",
          averageScore: null,
          bestRoll: null,
          maxBadges: null,
          headToHead: null,
        },
      },
      labels
    ),
  // Even on every line, ties included in the duel.
  "all-ties": () =>
    renderVersus(
      {
        left: regular,
        right: { ...regular, name: "Nyx" },
        headToHead: { days: 1, left: 0, right: 0, ties: 1 },
        winners: {
          totalScore: "tie",
          totalRolls: "tie",
          averageScore: "tie",
          bestRoll: "tie",
          maxBadges: "tie",
          headToHead: "tie",
        },
      },
      labels
    ),
  // Long names on both sides and the widest numbers.
  "long-names": () =>
    renderVersus(
      {
        ...duel,
        left: longName,
        right: {
          ...regular,
          name: "Une personne au pseudo vraiment très très long",
        },
        headToHead: { days: 1_204, left: 1_010, right: 150, ties: 44 },
      },
      labels
    ),
} satisfies Previews;
