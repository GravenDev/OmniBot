import { speedOf } from "#modules/chess/speed.js";
import type {
  ChessSource,
  GameSummary,
  ParsedGame,
} from "#modules/chess/types.js";
import { dateFromHeaders, parseGame } from "./pgn.js";

export function lastPathSegment(value: string): string | null {
  try {
    return new URL(value).pathname.split("/").findLast(Boolean) ?? null;
  } catch {
    return null;
  }
}

function isChessSiteUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return (
      host === "lichess.org" ||
      host.endsWith(".lichess.org") ||
      host === "chess.com" ||
      host.endsWith(".chess.com")
    );
  } catch {
    return false;
  }
}

/** Builds the summary of one game, reusing the header parsing of `pgn.ts`. */
export function gameSummaryFromPgn(
  pgn: string,
  source: ChessSource,
  id: string,
  url?: string | null,
  apiSpeed?: string
): GameSummary | null {
  const game = parseGame(pgn);
  return game ? summaryOfGame(game, pgn, source, id, url, apiSpeed) : null;
}

/** The summary of a game already parsed from `pgn`. */
export function summaryOfGame(
  game: ParsedGame,
  pgn: string,
  source: ChessSource,
  id: string,
  url?: string | null,
  apiSpeed?: string
): GameSummary {
  const { headers } = game;
  const timeControl = headers.get("TimeControl") ?? "";
  const site = headers.get("Site");
  const link = url || (site && isChessSiteUrl(site) ? site : null);

  return {
    id: id || (site ? lastPathSegment(site) : null) || "game",
    source,
    white: headers.get("White") ?? "?",
    black: headers.get("Black") ?? "?",
    result: game.result,
    timeControl,
    speed: speedOf(timeControl, apiSpeed),
    playedAt: dateFromHeaders(headers),
    url: link ?? null,
    pgn: pgn.trim(),
  };
}
