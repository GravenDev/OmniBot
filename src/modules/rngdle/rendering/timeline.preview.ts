import { previewT, type Previews } from "#lib/images/preview.js";
import { DAY_MS } from "#modules/rngdle/days.js";
import fr from "#modules/rngdle/i18n/fr.json" with { type: "json" };
import { monthsBetween, nextMonth } from "#modules/rngdle/periods.js";
import { timelineLabels } from "./labels.js";
import { renderTimeline, type TimelinePin } from "./timeline.js";

const t = await previewT("rngdle", fr);
const NOW = new Date(Date.UTC(2026, 11, 13, 9, 41));
const formatDate = new Intl.DateTimeFormat("fr", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

// A fixed sequence standing in for luck, the same on every run.
function placements(count: number, seed: number): number[] {
  let state = seed;
  return Array.from({ length: count }, () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return (state / 2 ** 31) * 100;
  });
}

// One roll a day from the first one to today, a day missed now and then;
// only the mythics, anomalies and trash rolls become pins.
function render(firstRoll: Date, { seed = 7, username = "Kalimba" } = {}) {
  const days = Math.floor((NOW.getTime() - firstRoll.getTime()) / DAY_MS) + 1;
  const rolled = placements(days, seed)
    .map((percent, day) => ({
      at: new Date(firstRoll.getTime() + day * DAY_MS),
      percent,
    }))
    .filter((_, day) => day === 0 || day % 11 !== 5);
  const pins: TimelinePin[] = rolled.flatMap(({ at, percent }) => {
    const tier =
      percent >= 99
        ? ("MYTHIC" as const)
        : percent >= 95
          ? ("ANOMALY" as const)
          : percent < 1
            ? ("TRASH" as const)
            : null;
    if (!tier) {
      return [];
    }
    const score = Math.round(
      tier === "TRASH" ? percent * 40 : 40_000 * 50 ** ((percent - 95) / 5)
    );
    return [{ at, tier, score, dateText: formatDate.format(at) }];
  });
  const from = new Date(
    Date.UTC(firstRoll.getUTCFullYear(), firstRoll.getUTCMonth(), 1)
  );
  const to = nextMonth(NOW);
  return renderTimeline(
    {
      username,
      avatar: null,
      from,
      to,
      firstRoll,
      now: NOW,
      months: monthsBetween("fr", from, to),
      pins,
      totalRolls: rolled.length,
    },
    timelineLabels(t, "fr", { count: rolled.length, firstRoll })
  );
}

export default {
  // The first roll today: no pin, the line just started.
  "first-roll": () => render(new Date(Date.UTC(2026, 11, 13, 8))),
  "two-months": () => render(new Date(Date.UTC(2026, 9, 18, 8)), { seed: 3 }),
  // Two mythics days apart in June: their labels take alternate rows.
  typical: () => render(new Date(Date.UTC(2026, 5, 2, 8))),
  // Three years of rolls: pins crowd, stack up to three lanes, and the
  // mythics' labels run into each other.
  "three-years": () =>
    render(new Date(Date.UTC(2024, 0, 4, 8)), {
      seed: 11,
      username: "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
    }),
} satisfies Previews;
