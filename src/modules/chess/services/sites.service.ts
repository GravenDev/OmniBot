import { declareService, type Service } from "#lib/module/service.js";
import { gameSummaryFromPgn } from "#modules/chess/games/summary.js";
import type { LiveSnapshot } from "#modules/chess/live/types.js";
import type {
  ChessSiteClient,
  MoveStream,
  ParsedGameUrl,
} from "#modules/chess/sites/types.js";
import { gameUrl } from "#modules/chess/sites/url.js";
import type { ChessSite } from "#modules/chess/types.js";
import type { GameSummary } from "#modules/chess/types.js";
import chesscom from "./chesscom.service.js";
import lichess from "./lichess.service.js";

const SITES = { lichess, chesscom } satisfies Record<
  ChessSite,
  ChessSiteClient
>;

/** The chess sites, found by source or by game URL. */
class SitesService implements Service {
  siteOf(source: ChessSite): ChessSiteClient {
    return SITES[source];
  }

  /** The streams of the sites that push moves, to close a watch's. */
  readonly moveStreams: MoveStream[] = Object.values(SITES).flatMap(
    (site: ChessSiteClient) => (site.moveStream ? [site.moveStream] : [])
  );

  parseGameUrl(raw: string): ParsedGameUrl {
    const url = gameUrl(raw);
    for (const site of Object.values(SITES)) {
      const game = site.parseUrl(url, raw);
      if (game) return game;
    }
    throw new Error(`Unsupported game URL host: ${url.hostname}`);
  }

  /** The game a page URL names, for `/chess game url`. */
  async fetchGameFromUrl(url: string): Promise<GameSummary> {
    const game = this.parseGameUrl(url);
    const imported = await this.siteOf(game.source).importGame(game);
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
  async gameFromUrl(url: string): Promise<LiveSnapshot | null> {
    const parsed = this.parseGameUrl(url);
    return this.siteOf(parsed.source).liveGame(parsed.id, url);
  }
}

export default declareService(new SitesService());
