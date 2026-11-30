import type { GameResult } from "#modules/chess/types.js";

export type LiveSource = "lichess" | "chesscom";

/** One followed game, as stored in the database and shown in its message. */
export interface LiveGame {
  id: string;
  source: LiveSource;
  gameId: string;
  url: string;
  guildId: string;
  channelId: string;
  messageId: string;
  ownerId: string;
  white: string;
  black: string;
  timeControl: string;
  /** The requested player (when watching a username) is drawn at the bottom. */
  flipped: boolean;
  /** UCI moves, as published by the live feed. */
  moves: string[];
  /** Non-standard starting position (Lichess "From Position", Chess960). */
  startFen?: string | undefined;
  finished: boolean;
  result: GameResult;
}

/** A game as its site's feed shows it now. */
export interface LiveSnapshot {
  source: LiveSource;
  gameId: string;
  url: string;
  white: string;
  black: string;
  timeControl: string;
  /** UCI moves, in the order they were played. */
  moves: string[];
  /** Non-standard starting position, needed to replay those UCI moves. */
  startFen?: string | undefined;
  finished: boolean;
  /** Only set once the feed reports the game over; never stored in the DB. */
  result: GameResult;
}
