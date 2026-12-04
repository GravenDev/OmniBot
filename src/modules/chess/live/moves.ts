import type { Chess } from "chessops";
import { makeUci, parseUci } from "chessops";
import { startingPosition } from "chessops/pgn";
import { parseSan } from "chessops/san";
import { playStep } from "#modules/chess/games/pgn.js";
import type { ParsedGame, Step } from "#modules/chess/types.js";

/**
 * Live feeds publish UCI moves, not SAN. Rebuild the very same `ParsedGame`
 * the PGN reader produces so the board, the navigation and the move list all
 * share one representation.
 */
export function gameFromUci(
  moves: string[],
  headers: Map<string, string> = new Map()
): ParsedGame | null {
  let position: Chess;
  try {
    position = startingPosition(headers).unwrap() as Chess;
  } catch {
    return null;
  }

  const positions: Chess[] = [position.clone()];
  const steps: Step[] = [];
  for (const uci of moves) {
    const move = parseUci(uci.trim());
    // A null move ("0000") has no origin square: ignore it rather than drop
    // the whole game because a feed sent one.
    if (!move || !("from" in move)) continue;
    if (!position.isLegal(move)) return null;
    steps.push(playStep(position, move));
    positions.push(position.clone());
  }

  // Live watches only follow standard games: the feeds refuse variants.
  return { headers, variant: "chess", positions, steps, result: "unknown" };
}

/**
 * Lichess's exports and Chess.com's daily PGNs publish SAN. Store UCI instead
 * so every source feeds the same board renderer, which replays the moves with
 * the standard rules.
 */
export function uciMoves(game: ParsedGame): string[] | null {
  if (game.variant === "chess") {
    return game.steps.map((step) => makeUci(step.move));
  }
  // Another variant was replayed with its own rules: replay it again with the
  // standard ones, as the board will, so a game they refuse is not watched.
  return sanToUci(
    game.steps.map((step) => step.san),
    game.headers.get("FEN") || undefined
  );
}

export function sanToUci(sans: string[], fen?: string): string[] | null {
  let position: Chess;
  try {
    const headers = new Map(fen ? [["FEN", fen]] : []);
    position = startingPosition(headers).unwrap() as Chess;
  } catch {
    return null;
  }

  const ucis: string[] = [];
  for (const san of sans) {
    const move = parseSan(position, san.trim());
    if (!move || !("from" in move)) return null;
    ucis.push(makeUci(move));
    position.play(move);
  }
  return ucis;
}

export const LIVE_MOVE_LINES = 8;

/**
 * The last eight rounds, one per line, like a PGN score sheet: `4. e4 e5`.
 * An unfinished round shows `--` for the move not played yet. Older rounds
 * scroll away instead of growing the message forever.
 */
export function moveNotation(
  steps: Step[],
  ply: number,
  lines = LIVE_MOVE_LINES,
  start?: Pick<Chess, "turn" | "fullmoves">
): string {
  const played = Math.min(ply, steps.length);
  if (played <= 0) return "";
  const offset = start?.turn === "black" ? 1 : 0;
  const baseFullmove = start?.fullmoves ?? 1;
  const totalRounds = Math.ceil((played + offset) / 2);
  const firstRoundOffset = Math.max(0, totalRounds - lines);
  const rows: string[] = [];
  for (let r = firstRoundOffset; r < totalRounds; r++) {
    const round = baseFullmove + r;
    const whiteIndex = r * 2 - offset;
    const blackIndex = whiteIndex + 1;
    const white =
      whiteIndex >= 0 && whiteIndex < played
        ? steps[whiteIndex]?.san
        : undefined;
    const black =
      blackIndex >= 0 && blackIndex < played
        ? steps[blackIndex]?.san
        : undefined;
    rows.push(`${round}. ${white ?? "--"} ${black ?? "--"}`);
  }
  return rows.join("\n");
}
