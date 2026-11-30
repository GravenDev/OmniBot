import { parseGame } from "#modules/chess/games/pgn.js";
import {
  lastPathSegment,
  summaryOfGame,
} from "#modules/chess/games/summary.js";
import { uciMoves } from "#modules/chess/live/moves.js";
import { pollInterval } from "#modules/chess/live/polling.js";
import type { LiveSnapshot } from "#modules/chess/live/types.js";
import streams from "#modules/chess/services/lichess-streams.service.js";
import requests from "#modules/chess/services/site-requests.service.js";
import { asObject, asString } from "#modules/chess/sites/json.js";
import { listWindow, MAX_GAMES } from "#modules/chess/sites/listing.js";
import type { ChessSite, ParsedGameUrl } from "#modules/chess/sites/types.js";
import { pathSegments } from "#modules/chess/sites/url.js";
import type { GameSummary } from "#modules/chess/types.js";

/** A Lichess game aborted or never started: over, with no result. */
function neverPlayed(headers: Map<string, string>): boolean {
  const termination = headers.get("Termination");
  return termination === "Aborted" || termination === "No start";
}

function newestFirst<T>(items: T[], timeOf: (item: T) => number): T[] {
  return items.toSorted((a, b) => timeOf(b) - timeOf(a)).slice(0, MAX_GAMES);
}

function pgnBlocks(text: string): string[] {
  // A blank line also separates the headers from the movetext of one game.
  // A new header line after movetext starts the next game; an `[Event` tag
  // also does so when the previous block had headers but no movetext at all.
  const blocks: string[] = [];
  let current: string[] = [];
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    const trimmed = line.trim();
    const hasMoves = current.some((previous) => {
      const previousTrimmed = previous.trim();
      return previousTrimmed !== "" && !previousTrimmed.startsWith("[");
    });
    const hasHeaders = current.some((previous) =>
      previous.trim().startsWith("[")
    );
    if (
      trimmed.startsWith("[") &&
      hasHeaders &&
      (hasMoves || trimmed.startsWith("[Event "))
    ) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current.join("\n"));

  return blocks
    .map((block) => block.trim())
    .filter((block) => block.startsWith("["));
}

async function listGames(username: string): Promise<GameSummary[]> {
  const { since, until } = listWindow();
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${MAX_GAMES}&since=${since}&until=${until}&ongoing=true`;
  const text = await requests.text(url, {
    headers: { Accept: "application/x-chess-pgn" },
  });

  const games = pgnBlocks(text).flatMap((block) => {
    const game = parseGame(block);
    if (!game) return [];
    const { headers } = game;
    const site = headers.get("Site");
    const id =
      headers.get("GameId") ?? (site ? (lastPathSegment(site) ?? "") : "");
    const summary = summaryOfGame(game, block, "lichess", id, null);
    if (headers.get("Result") !== "*" || !id) return [summary];
    // Offering to watch it would poll a feed that will never report a result.
    if (neverPlayed(headers)) return [summary];
    // An ongoing game has no playable PGN link yet: build the page URL the
    // watch flow reads to follow it.
    return [{ ...summary, ongoing: true, url: `https://lichess.org/${id}` }];
  });
  return newestFirst(games, (game) => game.playedAt?.getTime() ?? 0);
}

function lichessGameSegment(segments: string[]): string | undefined {
  if (segments[0] !== "game") return segments[0];
  return segments[1] === "export" ? segments[2] : segments[1];
}

function parseUrl(url: URL, raw: string): ParsedGameUrl | null {
  const host = url.hostname.toLowerCase();
  if (host !== "lichess.org" && host !== "www.lichess.org") return null;
  const segment = lichessGameSegment(pathSegments(url));
  // Lichess also shares 12-character "full IDs"; the API only accepts their
  // first 8 characters, the last 4 being the browser's board orientation.
  // Other paths (`/tournament/…`, `/analysis/…`) are not games: reject them
  // before spending a request on the export endpoint.
  if (!segment || !/^[A-Za-z0-9]{8}(?:[A-Za-z0-9]{4})?$/.test(segment)) {
    throw new Error(`Unsupported Lichess game URL: ${raw}`);
  }
  return { source: "lichess", id: segment.slice(0, 8) };
}

/** Public, no auth: returns the ongoing game or the player's last one. */
async function currentGame(username: string): Promise<LiveSnapshot | null> {
  const data = asObject(
    await requests.json(
      `https://lichess.org/api/user/${encodeURIComponent(username)}/current-game`,
      { fresh: true }
    )
  );
  if (data?.["status"] !== "started") return null;
  const id = asString(data["id"]);
  if (!id) return null;
  // The current-game endpoint gives the position *after* the moves played.
  // The export carries the FEN header a From Position game starts from, so
  // the two feeds must not be mixed when building the board.
  return liveGame(id, `https://lichess.org/${id}`);
}

async function liveGame(id: string, url: string): Promise<LiveSnapshot | null> {
  const pgn = await requests.text(
    `https://lichess.org/game/export/${encodeURIComponent(id)}`,
    { headers: { Accept: "application/x-chess-pgn" }, fresh: true }
  );
  const game = parseGame(pgn);
  const moves = game && uciMoves(game);
  if (!game || !moves) return null;
  const summary = summaryOfGame(game, pgn, "lichess", id, url);
  const terminated = neverPlayed(game.headers);
  return {
    source: "lichess",
    gameId: id,
    url,
    white: summary.white,
    black: summary.black,
    timeControl: summary.timeControl,
    moves,
    startFen: game.headers.get("FEN") || undefined,
    finished: terminated || summary.result !== "unknown",
    result: terminated ? "unknown" : summary.result,
  };
}

const lichess: ChessSite = {
  id: "lichess",
  name: "Lichess",
  parseUrl,
  listGames,
  importGame: async (game) => ({
    pgn: await requests.text(
      `https://lichess.org/game/export/${encodeURIComponent(game.id)}`,
      { headers: { Accept: "application/x-chess-pgn" } }
    ),
  }),
  currentGame,
  liveGame,
  pollInterval,
  // Lichess streams each game's moves: a watch reads it at each move.
  moveStream: streams,
};

export default lichess;
