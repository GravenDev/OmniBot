import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { EngineLine, Evaluation } from "wintrchess/engine";
import { contextualizeMove } from "wintrchess/types";
import { parseGame } from "#modules/chess/games/pgn.js";
import { RATING_ORDER } from "#modules/chess/ratings.js";
import type { ParsedGame } from "#modules/chess/types.js";
import { moveAccuracy } from "./accuracy.js";
import { buildAnalysis, NodeEngine, rejectionError } from "./analyse.js";

const PGN = `[Event "Test"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 *`;

const game = parseGame(PGN) as ParsedGame;

function linesFor(values: number[]): EngineLine[][] {
  return game.positions.map((position, i) => {
    const move = game.steps[i]?.move;
    const evaluation: Evaluation = { type: "cp", value: values[i] ?? 0 };
    return [
      {
        depth: 12,
        index: 1,
        moves: move ? [contextualizeMove(position, move)] : [],
        evaluation,
      },
    ];
  });
}

describe("buildAnalysis", () => {
  it("falls back to best and neutral accuracy without engine lines", () => {
    const analysis = buildAnalysis([], game);

    expect(analysis.ratings).toEqual(game.steps.map(() => "best"));
    expect(analysis.evaluations).toEqual(
      game.positions.map(() => ({ type: "cp", value: 0 }))
    );
    expect(analysis.counts).toEqual({
      white: [{ rating: "best", count: 2 }],
      black: [{ rating: "best", count: 2 }],
    });
    // moveAccuracy(neutral, neutral) is 103.16 - 3.17.
    expect(analysis.accuracies.white).toBeCloseTo(99.99);
    expect(analysis.accuracies.black).toBeCloseTo(99.99);
  });

  it("averages per-move accuracy for each side", () => {
    // Every move is a blunder from the mover's point of view: White drops from
    // +100 to -100, Black from -100 to +100, and so on. Both sides must lose
    // the same accuracy: the formula takes White-relative engine evaluations.
    const values = [100, -100, 100, -100, 100];
    const evaluations: Evaluation[] = values.map((value) => ({
      type: "cp",
      value,
    }));
    const analysis = buildAnalysis(linesFor(values), game);
    expect(analysis.evaluations).toEqual(evaluations);
    const expectedWhite =
      (moveAccuracy(evaluations[0]!, evaluations[1]!, "white") +
        moveAccuracy(evaluations[2]!, evaluations[3]!, "white")) /
      2;
    const expectedBlack =
      (moveAccuracy(evaluations[1]!, evaluations[2]!, "black") +
        moveAccuracy(evaluations[3]!, evaluations[4]!, "black")) /
      2;

    expect(analysis.accuracies.white).toBeCloseTo(expectedWhite);
    expect(analysis.accuracies.black).toBeCloseTo(expectedBlack);
    expect(analysis.accuracies.black).toBeCloseTo(analysis.accuracies.white);
    expect(analysis.accuracies.black).toBeLessThan(60);
  });

  it("counts every move once, ordered by RATING_ORDER", () => {
    const analysis = buildAnalysis(linesFor([0, 100, 600, 1200, 1500]), game);

    for (const side of ["white", "black"] as const) {
      const counts = analysis.counts[side];
      const ratings = counts.map(({ rating }) => rating);
      expect(ratings).toEqual(RATING_ORDER.filter((r) => ratings.includes(r)));
      expect(counts.every(({ count }) => count > 0)).toBe(true);
      expect(counts.reduce((total, { count }) => total + count, 0)).toBe(2);
    }
    expect(analysis.ratings).toHaveLength(game.steps.length);
  });
});

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdin: EventEmitter & { write: ReturnType<typeof vi.fn> };
    stdout: EventEmitter;
    stderr: EventEmitter;
    killed: boolean;
    kill: () => void;
  };
  child.stdin = Object.assign(new EventEmitter(), { write: vi.fn() });
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = vi.fn();
  return child;
}

describe("NodeEngine", () => {
  it("survives a write to a Stockfish that has died, and reports it", () => {
    const child = fakeChild();
    const engine = new NodeEngine(child as unknown as ChildProcess);
    const onError = vi.fn();
    engine.on("error", onError);

    // EPIPE: an 'error' with no listener would crash the whole bot.
    expect(() =>
      child.stdin.emit("error", new Error("write EPIPE"))
    ).not.toThrow();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("EPIPE"));
  });

  it("fails the next command at once once Stockfish has exited", async () => {
    const child = fakeChild();
    const engine = new NodeEngine(child as unknown as ChildProcess);
    child.emit("close", 1);

    const onError = vi.fn();
    engine.on("error", onError);
    engine.sendCommand("isready");
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith(expect.stringContaining("code 1"));
    expect(child.stdin.write).not.toHaveBeenCalled();
  });

  it("does not abort the analysis on a warning written to stderr", () => {
    const child = fakeChild();
    const engine = new NodeEngine(child as unknown as ChildProcess);
    const onError = vi.fn();
    engine.on("error", onError);

    child.stderr.emit(
      "data",
      "info string NNUE file not found, using fallback"
    );

    expect(onError).not.toHaveBeenCalled();
  });
});

describe("rejectionError", () => {
  it("turns what wintrchess rejects with into an Error with a message", () => {
    expect(rejectionError("Stockfish exited")).toEqual(
      new Error("Stockfish exited")
    );
    expect(rejectionError(undefined).message).toMatch(/did not answer/);
    const error = new Error("kept");
    expect(rejectionError(error)).toBe(error);
  });
});
