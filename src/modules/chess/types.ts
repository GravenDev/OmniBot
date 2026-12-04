import type { Rules } from "chessops";
import type { Chess, NormalMove } from "chessops";
import type { Classification } from "wintrchess/classify";
import type { Evaluation } from "wintrchess/engine";
import type { Speed } from "./speed.js";

/** A chess site the bot reads games from, as the module names it. */
export type ChessSite = "lichess" | "chesscom";
/** Where a game comes from: a chess site, a link, or a pasted PGN. */
export type ChessSource = ChessSite | "url" | "pgn";
export type ChessMode = "view" | "report" | "analyse";
export type ChessView = "board" | "analyse" | "report";
export type ChessSide = "white" | "black";
export type GameResult = "white" | "black" | "draw" | "unknown";

/** Inclusive 1-based half-move range rendered in an animated board replay. */
export interface PlyRange {
  from: number;
  to: number;
}

/** The tab a session opens on, before the member switches with the buttons. */
export function viewForMode(mode: ChessMode): ChessView {
  if (mode === "report") return "report";
  if (mode === "analyse") return "analyse";
  return "board";
}

export interface GameSummary {
  id: string;
  source: ChessSource;
  white: string;
  black: string;
  result: GameResult;
  timeControl: string;
  speed: Speed;
  playedAt: Date | null;
  url: string | null;
  pgn: string;
  /** Still running on the site: the list offers to watch it live. */
  ongoing?: boolean;
}

export interface Step {
  san: string;
  move: NormalMove;
}

export interface ParsedGame {
  headers: Map<string, string>;
  /** chessops' rules: "chess" for standard games, Chess960 included. */
  variant: Rules;
  positions: Chess[];
  steps: Step[];
  result: GameResult;
}

/** True when Stockfish can analyse the game (standard chess, Chess960 included). */
export function isAnalysable(parsed: ParsedGame): boolean {
  return parsed.variant === "chess";
}

export interface RatingCount {
  rating: Classification;
  count: number;
}

export interface GameAnalysis {
  accuracies: Record<ChessSide, number>;
  ratings: Classification[];
  /** White-relative evaluation of every position, including the final one. */
  evaluations: Evaluation[];
  counts: Record<ChessSide, RatingCount[]>;
}

export interface ChessSession {
  id: string;
  ownerId: string;
  mode: ChessMode;
  view: ChessView;
  side: ChessSide;
  games: GameSummary[];
  /** Username whose account supplied the list, when there is one. */
  requestedPlayer?: string;
  /** Username per site, for a list merged from several linked accounts. */
  requestedPlayers?: Partial<Record<ChessSite, string>>;
  /** Linked sites whose games could not be fetched: the list lacks them. */
  unavailableSites?: ChessSite[];
  page: number;
  parsed?: ParsedGame;
  ply: number;
  flipped: boolean;
  /** Whether the board tab currently displays an animated WebP replay. */
  animated?: boolean;
  /** Active half-move range when `animated` is true; undefined = whole game. */
  range?: PlyRange | undefined;
  /** Language the range was typed in, which also labels it in the subtitle. */
  locale?: string;
  analysis?: GameAnalysis;
  /** Shared by simultaneous button presses so the engine starts only once. */
  pendingAnalysis?: { readonly promise: Promise<GameAnalysis> };
  /** Monotonic UI state revision to drop stale async renders/edits. */
  revision?: number;
  expiresAt: number;
}
