import type { Classification } from "wintrchess/classify";
import type { ChessSite } from "#modules/chess/types.js";
import type { ChessSession, ChessSide, GameSummary } from "./types.js";

export const RATING_ASSETS: Record<Classification, string> = {
  brilliant: "brilliant",
  critical: "critical",
  best: "best",
  excellent: "excellent",
  okay: "good",
  inaccuracy: "inaccuracy",
  mistake: "mistake",
  blunder: "blunder",
  miss: "miss",
  theory: "book",
  forced: "forced",
  risky: "risky",
};

export const RATING_ORDER: Classification[] = [
  "brilliant",
  "critical",
  "best",
  "excellent",
  "okay",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
  "theory",
  "forced",
  "risky",
];

/**
 * The account a request asked about in `game`: the one linked on the game's
 * site when the list merges several sites, else the single requested one.
 */
export function requestedPlayerOf(
  owner: Pick<ChessSession, "requestedPlayer" | "requestedPlayers">,
  game: GameSummary
): string | undefined {
  return (
    owner.requestedPlayers?.[game.source as ChessSite] ?? owner.requestedPlayer
  );
}

/**
 * The colour an account played in one game. Used for both the list outcomes
 * and the report side of username-based requests; null when the account is
 * unknown on that game (an imported PGN, for instance).
 */
export function playerSide(
  game: GameSummary,
  requestedPlayer?: string
): ChessSide | null {
  if (!requestedPlayer) return null;
  const requested = requestedPlayer.toLowerCase();
  if (game.white.toLowerCase() === requested) return "white";
  if (game.black.toLowerCase() === requested) return "black";
  return null;
}

/** Game outcomes from the point of view of the player being asked about. */
export const OUTCOME_EMOJI = {
  win: "✅",
  loss: "❌",
  draw: "🤝",
  unknown: "❔",
} as const;
