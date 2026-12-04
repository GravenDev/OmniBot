import { parseVariant } from "chessops/pgn";
import { declareService, type Service } from "#lib/module/service.js";
import { parseGame, resultFromTag } from "#modules/chess/games/pgn.js";
import {
  gameSummaryFromPgn,
  lastPathSegment,
} from "#modules/chess/games/summary.js";
import { uciMoves } from "#modules/chess/live/moves.js";
import { pollInterval } from "#modules/chess/live/polling.js";
import type { LiveSnapshot } from "#modules/chess/live/types.js";
import {
  intersectingArchives,
  archivesFromIndex,
  summariesFromArchives,
} from "#modules/chess/sites/chesscom/archives.js";
import { decodeTcn } from "#modules/chess/sites/chesscom/tcn.js";
import { parseUrl, callbackKind } from "#modules/chess/sites/chesscom/url.js";
import {
  asObject,
  asString,
  stringAt,
  type JsonObject,
} from "#modules/chess/sites/json.js";
import { listWindow, MAX_GAMES } from "#modules/chess/sites/listing.js";
import type {
  ChessSiteClient,
  ImportedPgn,
  ParsedGameUrl,
} from "#modules/chess/sites/types.js";
import { speedOf } from "#modules/chess/speed.js";
import type { GameSummary } from "#modules/chess/types.js";
import requests, { RateLimitedError } from "./site-requests.service.js";

/**
 * Chess.com's live feed is the callback its own web client reads, not its
 * public API: it is read at most every 15 seconds.
 */
const CHESSCOM_MIN_INTERVAL_MS = 15_000;

class ChesscomService implements ChessSiteClient, Service {
  readonly id = "chesscom";

  parseUrl(url: URL, raw: string): ParsedGameUrl | null {
    return parseUrl(url, raw);
  }

  pollInterval(timeControl: string): number {
    return Math.max(pollInterval(timeControl), CHESSCOM_MIN_INTERVAL_MS);
  }

  /**
   * The monthly archives only hold finished games. This public endpoint lists
   * the player's ongoing daily games, the only Chess.com games that can be
   * watched live by username.
   */
  private async currentGames(username: string): Promise<GameSummary[]> {
    // The same endpoint feeds the list and the watch: a fresh read matters when
    // a daily game has just moved.
    const data = asObject(
      await requests.json(
        `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/games`,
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

  async listGames(username: string): Promise<GameSummary[]> {
    const { since, until } = listWindow();
    const indexUrl = `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/games/archives`;
    const archives = archivesFromIndex(await requests.json(indexUrl));
    const selected = intersectingArchives(archives, since, until);
    // Ongoing daily games are not in the archives. A failure here must not hide
    // the finished games the archives did return.
    const current = this.currentGames(username).catch((err: unknown) => {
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
        result.status === "rejected" &&
        result.reason instanceof RateLimitedError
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

  /**
   * Chess.com's game page is a JavaScript app with no PGN in its HTML. Its web
   * client reads the callback below; the PGN itself lives in the monthly archive
   * of either player, matched by the game id at the end of the archive URL.
   */
  async importGame(game: ParsedGameUrl): Promise<ImportedPgn> {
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
  async currentGame(username: string): Promise<LiveSnapshot | null> {
    for (const game of await this.currentGames(username)) {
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

  async liveGame(id: string, url: string): Promise<LiveSnapshot | null> {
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
}

export default declareService(new ChesscomService());
