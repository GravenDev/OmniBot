import { parseVariant } from "chessops/pgn";
import { parseGame, resultFromTag } from "#modules/chess/games/pgn.js";
import {
  gameSummaryFromPgn,
  lastPathSegment,
} from "#modules/chess/games/summary.js";
import { uciMoves } from "#modules/chess/live/moves.js";
import { pollInterval } from "#modules/chess/live/polling.js";
import type { LiveSnapshot } from "#modules/chess/live/types.js";
import { decodeTcn } from "#modules/chess/sites/chesscom/tcn.js";
import {
  asObject,
  asString,
  stringAt,
  type JsonObject,
} from "#modules/chess/sites/json.js";
import { listWindow, MAX_GAMES } from "#modules/chess/sites/listing.js";
import type {
  ChessSite,
  ImportedPgn,
  ParsedGameUrl,
} from "#modules/chess/sites/types.js";
import { gameUrl, pathSegments } from "#modules/chess/sites/url.js";
import { speedOf } from "#modules/chess/speed.js";
import type { GameSummary } from "#modules/chess/types.js";
import requests, { RateLimitedError } from "./site-requests.service.js";

/**
 * Chess.com's live feed is the callback its own web client reads, not its
 * public API: it is read at most every 15 seconds.
 */
const CHESSCOM_MIN_INTERVAL_MS = 15_000;

interface ChesscomGame {
  id?: number | string;
  game_id?: number | string;
  url?: string;
  pgn?: string;
  end_time?: number;
  time_class?: string;
  time_control?: string;
}

function intersectingArchives(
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

function archivesFromIndex(index: unknown): string[] {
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
function summariesFromArchives(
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

/**
 * The monthly archives only hold finished games. This public endpoint lists
 * the player's ongoing daily games, the only Chess.com games that can be
 * watched live by username.
 */
async function currentGames(username: string): Promise<GameSummary[]> {
  // The same endpoint feeds the list and the watch: a fresh read matters when
  // a daily game has just moved.
  const data = asObject(
    await requests.json(
      `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games`,
      { fresh: true }
    )
  );
  const games = Array.isArray(data?.["games"]) ? data["games"] : [];
  return games.flatMap((value) => {
    const game = asObject(value);
    const pgn = typeof game?.["pgn"] === "string" ? game["pgn"] : null;
    const url = stringAt(game, "url");
    if (!pgn || !url || !/\[Result\s+"\*"\]/.test(pgn)) return [];
    const id = lastPathSegment(url);
    if (!id) return [];
    const rawControl = stringAt(game, "time_control") ?? undefined;
    const summary = gameSummaryFromPgn(pgn, "chesscom", id, url, rawControl);
    if (!summary) return [];
    return [
      {
        ...summary,
        ongoing: true,
        timeControl: rawControl || summary.timeControl,
        speed: rawControl
          ? speedOf(rawControl, stringAt(game, "time_class") ?? undefined)
          : summary.speed,
      },
    ];
  });
}

async function listGames(username: string): Promise<GameSummary[]> {
  const { since, until } = listWindow();
  const indexUrl = `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`;
  const archives = archivesFromIndex(await requests.json(indexUrl));
  const selected = intersectingArchives(archives, since, until);
  // Ongoing daily games are not in the archives. A failure here must not hide
  // the finished games the archives did return.
  const current = currentGames(username).catch((err: unknown) => {
    // Except a rate limit: the list would claim the player has no game.
    if (err instanceof RateLimitedError) throw err;
    return [];
  });

  // The month archives are independent (the requests still go one at a
  // time): a month that failed is left out rather than losing the window. A
  // rate limit is not: the site would refuse every later month too, and the
  // list would silently miss a whole period.
  const results = await Promise.allSettled(
    selected.map(async (url) => {
      const body = await requests.json(url);
      return body && typeof body === "object" && "games" in body
        ? body.games
        : [];
    })
  );
  const limited = results.find(
    (result) =>
      result.status === "rejected" && result.reason instanceof RateLimitedError
  );
  if (limited?.status === "rejected") {
    // `current` may have failed the same way: handle it before throwing.
    await current.catch(() => undefined);
    throw limited.reason;
  }
  const archived = summariesFromArchives(results, since, until);

  // The games still running come first: they are the ones worth watching.
  return [...(await current), ...archived].slice(0, MAX_GAMES);
}

function parseUrl(url: URL, raw: string): ParsedGameUrl | null {
  const host = url.hostname.toLowerCase();
  if (host !== "chess.com" && host !== "www.chess.com") return null;
  const [root, kind, id] = pathSegments(url);
  if (
    root !== "game" ||
    (kind !== "live" && kind !== "daily") ||
    !id ||
    !/^\d+$/.test(id)
  ) {
    throw new Error(`Unsupported Chess.com game URL: ${raw}`);
  }
  return { source: "chesscom", id, kind };
}

/**
 * Chess.com's game page is a JavaScript app with no PGN in its HTML. Its web
 * client reads the callback below; the PGN itself lives in the monthly archive
 * of either player, matched by the game id at the end of the archive URL.
 */
async function importGame(game: ParsedGameUrl): Promise<ImportedPgn> {
  const { id } = game;
  const callbackUrl = `https://www.chess.com/callback/${game.kind!}/game/${id}`;
  const callback = asObject(await requests.json(callbackUrl));
  const details = asObject(callback?.["game"]);
  const headers = asObject(details?.["pgnHeaders"]);
  const white = stringAt(headers, "White")?.toLowerCase();

  // Monthly archives are keyed by the end date: daily games can start in one
  // month and finish in the next one.
  let ended: Date | undefined;
  if (typeof details?.["endTime"] === "number") {
    ended = new Date((details["endTime"] as number) * 1000);
  } else {
    const date = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(
      stringAt(headers, "EndDate") ?? stringAt(headers, "Date") ?? ""
    );
    if (date?.[1] && date[2]) {
      ended = new Date(`${date[1]}-${date[2]}-01T00:00:00Z`);
    }
  }
  const year = ended ? String(ended.getUTCFullYear()) : undefined;
  const month = ended
    ? String(ended.getUTCMonth() + 1).padStart(2, "0")
    : undefined;
  if (!white || !year || !month) {
    throw new Error(`Chess.com game ${id} has no player and date`);
  }

  const archiveUrl = `https://api.chess.com/pub/player/${encodeURIComponent(
    white
  )}/games/${year}/${month}`;
  const archive = asObject(await requests.json(archiveUrl));
  const games: unknown[] = Array.isArray(archive?.["games"])
    ? (archive["games"] as unknown[])
    : [];
  const entry = games.find((value): value is JsonObject => {
    const candidate = asObject(value);
    return (
      !!candidate &&
      typeof candidate["pgn"] === "string" &&
      typeof candidate["url"] === "string" &&
      lastPathSegment(candidate["url"] as string) === id
    );
  });
  if (!entry) {
    throw new Error(`No PGN found in the Chess.com archive of ${white}`);
  }

  const pgn = entry["pgn"] as string;
  const timeClass = stringAt(entry, "time_class");
  return timeClass ? { pgn, timeClass } : { pgn };
}

/** Chess.com publishes only ongoing daily games by username, not live ones. */
async function currentGame(username: string): Promise<LiveSnapshot | null> {
  for (const game of await currentGames(username)) {
    const parsed = parseGame(game.pgn);
    const moves = parsed && uciMoves(parsed);
    if (!game.url || !parsed || !moves) continue;
    return {
      source: "chesscom",
      gameId: game.id,
      url: game.url,
      white: game.white,
      black: game.black,
      timeControl: game.timeControl,
      moves,
      startFen: parsed.headers.get("FEN") || undefined,
      finished: false,
      result: "unknown",
    };
  }
  return null;
}

function callbackKind(raw: string): "live" | "daily" {
  try {
    return parseUrl(gameUrl(raw), raw)?.kind ?? "live";
  } catch {
    return "live";
  }
}

async function liveGame(id: string, url: string): Promise<LiveSnapshot | null> {
  const data = asObject(
    await requests.json(
      `https://www.chess.com/callback/${callbackKind(url)}/game/${id}`,
      { fresh: true }
    )
  );
  const game = asObject(data?.["game"]);
  const headers = asObject(game?.["pgnHeaders"]);
  const white = asString(headers?.["White"]);
  const black = asString(headers?.["Black"]);
  const moves = decodeTcn(asString(game?.["moveList"]) ?? "");
  if (!white || !black || !moves) return null;
  // The board replays the moves with the standard rules, from the game's own
  // start for Chess960: another variant would not replay.
  if (parseVariant(asString(headers?.["Variant"]) ?? undefined) !== "chess") {
    return null;
  }
  const rawControl = asString(headers?.["TimeControl"]) ?? "";
  return {
    source: "chesscom",
    gameId: id,
    url,
    white,
    black,
    timeControl: rawControl,
    moves,
    startFen: asString(headers?.["FEN"]) ?? undefined,
    finished: game?.["isFinished"] === true,
    result: resultFromTag(asString(headers?.["Result"]) ?? undefined),
  };
}

const chesscom: ChessSite = {
  id: "chesscom",
  name: "Chess.com",
  parseUrl,
  listGames,
  importGame,
  currentGame,
  liveGame,
  pollInterval: (timeControl) =>
    Math.max(pollInterval(timeControl), CHESSCOM_MIN_INTERVAL_MS),
};

export default chesscom;
