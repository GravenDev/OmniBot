import {
  gameSummaryFromPgn,
  lastPathSegment,
} from "#modules/chess/games/summary.js";
import { MAX_GAMES } from "#modules/chess/sites/listing.js";
import { speedOf } from "#modules/chess/speed.js";
import type { GameSummary } from "#modules/chess/types.js";

interface ChesscomGame {
  id?: number | string;
  game_id?: number | string;
  url?: string;
  pgn?: string;
  end_time?: number;
  time_class?: string;
  time_control?: string;
}

export function intersectingArchives(
  urls: string[],
  since: number,
  until: number
): string[] {
  return urls.filter((archive) => {
    const match = /\/(\d{4})\/(\d{2})\/?$/.exec(archive);
    if (!match) return false;
    const year = Number(match[1] ?? "");
    const month = Number(match[2] ?? "");
    if (month < 1 || month > 12) return false;
    const start = Date.UTC(year, month - 1, 1);
    const end = Date.UTC(year, month, 1);
    return start <= until && end > since;
  });
}

export function archivesFromIndex(index: unknown): string[] {
  if (!index || typeof index !== "object" || !("archives" in index)) return [];
  return Array.isArray(index.archives)
    ? index.archives.filter((url): url is string => typeof url === "string")
    : [];
}

function endedWithin(
  game: ChesscomGame,
  since: number,
  until: number
): game is ChesscomGame & { end_time: number } {
  if (typeof game.end_time !== "number" || !Number.isFinite(game.end_time))
    return false;
  // Chess.com timestamps are seconds; the window boundaries are milliseconds.
  return game.end_time >= since / 1000 && game.end_time <= until / 1000;
}

function summaryFromChesscomGame(game: ChesscomGame): GameSummary | null {
  if (typeof game.pgn !== "string") return null;
  const summary = gameSummaryFromPgn(
    game.pgn,
    "chesscom",
    chesscomGameId(game),
    game.url ?? null,
    game.time_class ?? game.time_control
  );
  if (!summary) return null;
  return {
    ...summary,
    timeControl: game.time_control || summary.timeControl,
    speed: game.time_control
      ? speedOf(game.time_control, game.time_class)
      : summary.speed,
  };
}

/**
 * The newest games of the month archives that ended in the window. Parsing
 * replays every move: only the games the list keeps are parsed, in order,
 * until it has enough of them.
 */
export function summariesFromArchives(
  results: PromiseSettledResult<unknown>[],
  since: number,
  until: number
): GameSummary[] {
  const ended = results
    .flatMap((result) =>
      result.status === "fulfilled" && Array.isArray(result.value)
        ? (result.value as ChesscomGame[])
        : []
    )
    .filter((game) => endedWithin(game, since, until))
    .toSorted((a, b) => b.end_time - a.end_time);
  const summaries: GameSummary[] = [];
  for (const game of ended) {
    if (summaries.length === MAX_GAMES) break;
    const summary = summaryFromChesscomGame(game);
    if (summary) summaries.push(summary);
  }
  return summaries;
}

function chesscomGameId(game: ChesscomGame): string {
  const explicit = game.id ?? game.game_id;
  if (explicit !== undefined) return String(explicit);
  return game.url ? (lastPathSegment(game.url) ?? "") : "";
}
