import { previewT, type Previews } from "#lib/images/preview.js";
import type { ClashMode, ClashReport } from "./api.js";
import fr from "./i18n/fr.json" with { type: "json" };
import {
  playerStats,
  rankByWins,
  type StoredParticipation,
  type StoredPlayer,
} from "./stats.js";
import {
  leaderboardCard,
  profileStatCard,
  resultCard,
  standingsPage,
} from "./views.js";

const t = await previewT("clash-of-code", fr);

// Made-up CodinGame players, none of them real; their id is their index + 1.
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
  "Moi",
  "Timothée",
  "Anaïs",
  "Bob",
  "Gaspard",
  "Nour",
  "Elif",
];

const PLAYERS: StoredPlayer[] = NAMES.map((nickname, index) => ({
  codingamerId: index + 1,
  nickname,
  avatarId: null,
  userId: index % 3 === 0 ? `member-${index}` : null,
}));
const byId = new Map(PLAYERS.map((player) => [player.codingamerId, player]));

/** A finished game of `count` players, as CodinGame reports it. */
function report(mode: ClashMode | null, count: number): ClashReport {
  return {
    handle: "preview",
    mode,
    startedAt: null,
    started: true,
    finished: true,
    players: PLAYERS.slice(0, count).map((player, index) => ({
      codingamerId: player.codingamerId,
      nickname: player.nickname,
      avatarId: null,
      rank: index + 1,
      score: Math.max(0, 100 - index * 6),
      durationMs: 52_000 + index * 41_000,
      criterion: mode === "SHORTEST" ? 104 + index * 23 : null,
      language: "Python3",
    })),
  };
}

/**
 * `games` games among the first `players` players, six at a time in turn;
 * the lowest id of a game wins it, so the first players win the most.
 */
function participations(players: number, games: number): StoredParticipation[] {
  return Array.from({ length: games }, (_, game) => {
    const seated = Array.from(
      { length: Math.min(6, players) },
      (_, seat) => ((game * 7 + seat) % players) + 1
    ).sort((a, b) => a - b);
    return seated.map((codingamerId, index) => ({
      codingamerId,
      rank: index + 1,
      score: Math.max(0, 100 - index * 15 - (game % 4) * 5),
      durationMs: 60_000 + index * 35_000 + (game % 5) * 12_000,
    }));
  }).flat();
}

function leaderboard(
  mode: ClashMode | null,
  rows: StoredParticipation[],
  page: number,
  callerId: number | null,
  players: ReadonlyMap<number, StoredPlayer> = byId
) {
  const found = standingsPage(rankByWins(rows), page, callerId);
  if (!found) {
    throw new Error("Empty preview leaderboard");
  }
  return leaderboardCard(t, "fr", mode, found, players, new Map(), null);
}

function profile(
  player: StoredPlayer,
  rows: StoredParticipation[],
  withRank = true
) {
  const stats = playerStats(
    rows.filter((row) => row.codingamerId === player.codingamerId)
  );
  if (!stats) {
    throw new Error(`No preview games for ${player.nickname}`);
  }
  const everyone = rankByWins(rows);
  const standing = everyone.find(
    (row) => row.codingamerId === player.codingamerId
  );
  return profileStatCard(
    t,
    "fr",
    player,
    stats,
    withRank && standing
      ? { position: standing.rank, total: everyone.length }
      : null,
    null
  );
}

const SERVER = participations(NAMES.length, 140);
// Years of games: wins and games in thousands.
const VETERANS = participations(12, 2_400);

export default {
  // resultCard: its subtitle counts every player, the card keeps 20.
  "result-two": () => resultCard(t, "fr", report("SHORTEST", 2), null, []),
  "result-over-limit": () =>
    resultCard(t, "fr", report("REVERSE", NAMES.length), null, []),
  "result-unknown-mode": () => resultCard(t, "fr", report(null, 4), null, []),

  "leaderboard-one-player": () =>
    leaderboard("FASTEST", participations(1, 3), 1, 1),
  // Page 1 of 3, the caller (the last one) drawn apart under the page.
  "leaderboard-caller-elsewhere": () =>
    leaderboard(null, SERVER, 1, rankByWins(SERVER).at(-1)!.codingamerId),
  "leaderboard-last-page": () => leaderboard(null, SERVER, 3, null),
  "leaderboard-thousands": () => leaderboard("SHORTEST", VETERANS, 1, null),
  // A player gone from the stored players shows as « ? ».
  "leaderboard-unknown-player": () =>
    leaderboard(
      "REVERSE",
      participations(8, 30),
      1,
      null,
      new Map(PLAYERS.slice(1, 8).map((p) => [p.codingamerId, p]))
    ),

  "profile-linked": () => profile(PLAYERS[0]!, SERVER),
  "profile-long-name": () => profile(PLAYERS[1]!, SERVER),
  "profile-one-game": () =>
    profile(PLAYERS[26]!, [
      { codingamerId: 27, rank: 4, score: 37, durationMs: 312_000 },
    ]),
  "profile-veteran": () => profile(PLAYERS[3]!, VETERANS),
  "profile-no-rank": () => profile(PLAYERS[4]!, SERVER, false),
} satisfies Previews;
