import { gameSummaryFromPgn } from "#modules/chess/games/summary.js";
import type { LiveSnapshot, LiveSource } from "#modules/chess/live/types.js";
import type {
  ChessSite,
  MoveStream,
  ParsedGameUrl,
} from "#modules/chess/sites/types.js";
import { gameUrl } from "#modules/chess/sites/url.js";
import type { GameSummary } from "#modules/chess/types.js";
import chesscom from "./chesscom.service.js";
import lichess from "./lichess.service.js";

const SITES = { lichess, chesscom } satisfies Record<LiveSource, ChessSite>;

export function siteOf(source: LiveSource): ChessSite {
  return SITES[source];
}

/** True for a game source that is a chess site, not a URL or a pasted PGN. */
export function isLiveSource(source: string): source is LiveSource {
  return Object.hasOwn(SITES, source);
}

/** The streams of the sites that push moves, to close a watch's. */
export const moveStreams: MoveStream[] = Object.values(SITES).flatMap(
  (site: ChessSite) => (site.moveStream ? [site.moveStream] : [])
);

export function parseGameUrl(raw: string): ParsedGameUrl {
  const url = gameUrl(raw);
  for (const site of Object.values(SITES)) {
    const game = site.parseUrl(url, raw);
    if (game) return game;
  }
  throw new Error(`Unsupported game URL host: ${url.hostname}`);
}

/** The game a page URL names, for `/chess view url`. */
export async function fetchGameFromUrl(url: string): Promise<GameSummary> {
  const game = parseGameUrl(url);
  const imported = await siteOf(game.source).importGame(game);
  const summary = gameSummaryFromPgn(
    imported.pgn,
    "url",
    game.id,
    url,
    imported.timeClass
  );
  if (!summary) {
    throw new Error(`Could not parse the PGN of the game: ${url}`);
  }
  return summary;
}

/** The game a page URL names, to watch it. */
export async function gameFromUrl(url: string): Promise<LiveSnapshot | null> {
  const parsed = parseGameUrl(url);
  return siteOf(parsed.source).liveGame(parsed.id, url);
}
