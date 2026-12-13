import { previewT, type Previews } from "#lib/images/preview.js";
import type { ClashMode } from "#modules/clash-of-code/api.js";
import fr from "#modules/clash-of-code/i18n/fr.json" with { type: "json" };
import { renderResult, type ResultLabels, type ResultRow } from "./result.js";

const t = await previewT("clash-of-code", fr);

function labels(mode: ClashMode | null, count: number): ResultLabels {
  return {
    locale: "fr",
    title: t("card.title"),
    subtitle: t("result.subtitle", {
      mode: mode ? t(`mode.${mode}`) : t("mode.unknown"),
      count,
    }),
    rank: t("table.rank"),
    player: t("table.player"),
    score: t("table.score"),
    time: t("table.time"),
    characters: t("table.characters"),
  };
}

// Made-up CodinGame nicknames, none of them a real player's.
const NAMES = [
  "lody_gives_teacup",
  "👑✨ Maximilien-Édouard 🧑‍💻🐉🇫🇷",
  "Idefa",
  "TheRealSegfault",
  "Bérénice",
  "kévin_du_92",
  "x",
  "Pierrot 🥖",
  "Zoé 🌙",
  "NullPointerArthur",
  "Mélusine",
  "dev404",
  "Sacha",
  "Hugo",
  "Inès",
  "Raphaël",
  "Léna",
  "Yanis",
  "Clara",
  "un_pseudo_vraiment_beaucoup_trop_long_pour_la_colonne",
];

/**
 * `count` players, best first: scores fall, times grow, some share a rank
 * (same score and time), and in the shortest mode every fifth player sent
 * no code that passed, so has no length.
 */
function rows(count: number, shortest: boolean): ResultRow[] {
  return NAMES.slice(0, count).map((name, index) => {
    const tied = index === 3 ? 2 : index;
    return {
      rank: tied + 1,
      name,
      avatar: null,
      score: Math.max(0, 100 - tied * 9),
      durationMs: 41_000 + tied * 73_500,
      criterion: shortest && index % 5 !== 4 ? 87 + tied * 61 : null,
    };
  });
}

function render(mode: ClashMode | null, list: ResultRow[]) {
  return renderResult(mode, null, list, labels(mode, list.length));
}

export default {
  "fastest-alone": () => render("FASTEST", rows(1, false)),
  fastest: () => render("FASTEST", rows(5, false)),
  "reverse-crowded": () => render("REVERSE", rows(20, false)),
  shortest: () => render("SHORTEST", rows(6, true)),
  // The narrower name column, long and emoji names, lengths in thousands.
  "shortest-crowded": () =>
    render(
      "SHORTEST",
      rows(20, true).map((row) => ({
        ...row,
        criterion: row.criterion && row.criterion * 9,
      }))
    ),
  "unknown-mode": () => render(null, rows(3, false)),
  // A game nobody finished: every score at 0, times past ten minutes.
  "all-failed": () =>
    render(
      "FASTEST",
      rows(4, false).map((row) => ({
        ...row,
        rank: 1,
        score: 0,
        durationMs: 900_000,
      }))
    ),
} satisfies Previews;
