import type { LiveSnapshot, LiveSource } from "#modules/chess/live/types.js";
import type { GameSummary } from "#modules/chess/types.js";

export interface ParsedGameUrl {
  source: LiveSource;
  id: string;
  kind?: "live" | "daily";
}

/** A game's PGN read from its site, for `/chess view url`. */
export interface ImportedPgn {
  pgn: string;
  timeClass?: string;
}

/**
 * A connection that announces each move of a watched game, opened by a site
 * that pushes them. The watcher still polls, less often, for a stream that
 * would stall unnoticed.
 */
export interface MoveStream {
  /** True while the watch's stream is open and reading moves. */
  has(id: string): boolean;
  /** Opens the watch's stream if it can; `ring` is called at each move. */
  ensure(id: string, gameId: string, ring: () => void): void;
  close(id: string): void;
  closeAll(): void;
}

/** What the module asks of a chess site: the rest never names one. */
export interface ChessSite {
  readonly id: LiveSource;
  /** The site's name, as the game list shows it. */
  readonly name: string;
  /**
   * The game a page URL names, null for another site's page; throws for a
   * page of this site that is no game.
   */
  parseUrl(url: URL, raw: string): ParsedGameUrl | null;
  /** The player's games of the last days, for `/chess view`. */
  listGames(username: string): Promise<GameSummary[]>;
  /** The PGN of the game a URL names. */
  importGame(game: ParsedGameUrl): Promise<ImportedPgn>;
  /** The game the player is playing now, to watch it. */
  currentGame(username: string): Promise<LiveSnapshot | null>;
  /** The game as it stands now, read at each poll of a watch. */
  liveGame(id: string, url: string): Promise<LiveSnapshot | null>;
  /** How long a watch waits before reading the game again. */
  pollInterval(timeControl: string): number;
  /** Set for a site that pushes the moves of a game. */
  readonly moveStream?: MoveStream;
}
