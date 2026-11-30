import type { Chess } from "chessops";
import {
  classify,
  type Classification,
  type ClassifyOptions,
} from "wintrchess/classify";
import {
  type EngineLine,
  type Evaluation,
  getTopLine,
  getWinPercentLoss,
} from "wintrchess/engine";
import { RATING_ORDER } from "#modules/chess/ratings.js";
import type {
  ChessSide,
  GameAnalysis,
  ParsedGame,
  RatingCount,
} from "#modules/chess/types.js";
import { mean, moveAccuracy } from "./accuracy.js";

const NEUTRAL: Evaluation = { type: "cp", value: 0 };

/** The mover is the side to move in the position before their move. */
function sideToMove(position: Chess | undefined): ChessSide {
  return position?.turn ?? "black";
}

function ratingCounts(counts: Map<Classification, number>): RatingCount[] {
  return RATING_ORDER.flatMap((rating) => {
    const count = counts.get(rating);
    return count === undefined || count === 0 ? [] : [{ rating, count }];
  });
}

/**
 * Turns engine lines (one set per position, including the final one) into
 * classifications, accuracies and counts. Kept pure so it can be tested
 * without spawning Stockfish.
 */
export function buildAnalysis(
  lines: EngineLine[][],
  game: ParsedGame
): GameAnalysis {
  const ratings: Classification[] = [];
  const counts: Record<ChessSide, Map<Classification, number>> = {
    white: new Map(),
    black: new Map(),
  };
  const accuracies: Record<ChessSide, number[]> = { white: [], black: [] };
  // getTopLine picks the deepest line of each MultiPV index, like classify.
  // Keep one evaluation per position so the analysis tab can draw its gauge.
  const evaluations = game.positions.map(
    (_, i) => getTopLine(lines[i] ?? [])?.evaluation ?? NEUTRAL
  );

  for (const [i, step] of game.steps.entries()) {
    const side = sideToMove(game.positions[i]);

    let rating: Classification = "best";
    // The opponent's previous win% loss is what makes a "miss" detectable.
    // Without both surrounding lines, leave it undefined: classify still works.
    let lastWinPercentLoss: number | undefined;
    if (i > 0 && lines[i - 1]?.length && lines[i]?.length) {
      lastWinPercentLoss = getWinPercentLoss(
        evaluations[i - 1]!,
        evaluations[i]!,
        sideToMove(game.positions[i - 1])
      );
    }

    const options: ClassifyOptions = {
      position: game.positions[i]!,
      move: step.move,
      engineLines: {
        previous: lines[i] ?? [],
        current: lines[i + 1] ?? [],
      },
      ...(lastWinPercentLoss === undefined ? {} : { lastWinPercentLoss }),
    };
    try {
      rating = classify(options);
    } catch {
      // A missing or inconsistent engine line must not abort the whole game.
    }
    ratings.push(rating);
    counts[side].set(rating, (counts[side].get(rating) ?? 0) + 1);

    // Engine evaluations are White-relative: the accuracy formula handles the
    // mover's perspective itself, so converting them here would apply it twice.
    const accuracy = moveAccuracy(evaluations[i]!, evaluations[i + 1]!, side);
    // Keep WintrChess's unbounded result here; views clamp it for display.
    accuracies[side].push(accuracy);
  }

  return {
    accuracies: {
      white: mean(accuracies.white),
      black: mean(accuracies.black),
    },
    ratings,
    evaluations,
    counts: {
      white: ratingCounts(counts.white),
      black: ratingCounts(counts.black),
    },
  };
}

/**
 * wintrchess rejects with the engine's text, or with nothing when Stockfish
 * does not answer in time: always log an Error, with its stack.
 */
export function rejectionError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  return new Error(
    reason === undefined ? "Stockfish did not answer in time" : String(reason)
  );
}
