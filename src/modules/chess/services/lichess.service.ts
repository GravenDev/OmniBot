import { declareService, type Service } from "#lib/module/service.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import {
  lastPathSegment,
  summaryOfGame,
} from "#modules/chess/games/summary.js";
import { uciMoves } from "#modules/chess/live/moves.js";
import { pollInterval } from "#modules/chess/live/polling.js";
import type { LiveSnapshot } from "#modules/chess/live/types.js";
import { asObject, asString } from "#modules/chess/sites/json.js";
import {
  neverPlayed,
  newestFirst,
  pgnBlocks,
} from "#modules/chess/sites/lichess/games.js";
import { parseUrl } from "#modules/chess/sites/lichess/url.js";
import { listWindow, MAX_GAMES } from "#modules/chess/sites/listing.js";
import type {
  ChessSiteClient,
  ImportedPgn,
  MoveStream,
  ParsedGameUrl,
} from "#modules/chess/sites/types.js";
import type { GameSummary } from "#modules/chess/types.js";
import streams from "./lichess-streams.service.js";
import requests from "./site-requests.service.js";

class LichessService implements ChessSiteClient, Service {
  readonly id = "lichess";
  // Lichess streams each game's moves: a watch reads it at each move.
  readonly moveStream: MoveStream = streams;

  parseUrl(url: URL, raw: string): ParsedGameUrl | null {
    return parseUrl(url, raw);
  }

  pollInterval(timeControl: string): number {
    return pollInterval(timeControl);
  }

  async importGame(game: ParsedGameUrl): Promise<ImportedPgn> {
    return {
      pgn: await requests.text(
        `https://lichess.org/game/export/${encodeURIComponent(game.id)}`,
        { headers: { Accept: "application/x-chess-pgn" } }
      ),
    };
  }

  async listGames(username: string): Promise<GameSummary[]> {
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

  /** Public, no auth: returns the ongoing game or the player's last one. */
  async currentGame(username: string): Promise<LiveSnapshot | null> {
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
    return this.liveGame(id, `https://lichess.org/${id}`);
  }

  async liveGame(id: string, url: string): Promise<LiveSnapshot | null> {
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
}

export default declareService(new LichessService());
