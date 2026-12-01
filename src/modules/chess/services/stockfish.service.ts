import { type ChildProcess, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { Engine, type EngineEvents, type EngineLine } from "wintrchess/engine";
import { declareService, type Service } from "#lib/module/service.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import {
  buildAnalysis,
  rejectionError,
} from "#modules/chess/analysis/analyse.js";
import type { GameAnalysis, ParsedGame } from "#modules/chess/types.js";

const logger = loggerMaker("chess");

const ANALYSIS_TIMEOUT_MS = 180_000;
const SEARCH_DEPTH = 12;
const LINE_COUNT = 3;

/** Engine adapter for the WASM Stockfish process spawned by Node. */
export class NodeEngine extends Engine {
  private readonly messages = new Set<EngineEvents["message"]>();
  private readonly errors = new Set<EngineEvents["error"]>();
  private partialLine = "";
  private terminated = false;
  /** Why the engine stopped: every later command fails with it at once. */
  private failure: string | null = null;

  constructor(private readonly child: ChildProcess) {
    super();
    this.child.stdout?.on("data", (chunk: Buffer | string) => {
      const lines = (this.partialLine + chunk.toString()).split("\n");
      this.partialLine = lines.pop() ?? "";
      for (const line of lines) {
        const message = line.endsWith("\r") ? line.slice(0, -1) : line;
        for (const listener of this.messages) {
          // One malformed engine line must not crash the bot: dispatching
          // the failure to the error listeners rejects the analysis instead.
          try {
            listener(message);
          } catch (error) {
            this.fail(`Stockfish output error: ${String(error)}`);
          }
        }
      }
    });
    // Stockfish writes warnings there; a dead engine shows through `close`.
    this.child.stderr?.on("data", (chunk: Buffer | string) => {
      logger.warn(`Stockfish stderr | ${chunk.toString().trim()}`);
    });
    // Writing to an engine that just died emits EPIPE here: unheard, that
    // error would crash the whole bot.
    this.child.stdin?.on("error", (error) =>
      this.fail(`Stockfish input closed: ${error.message}`)
    );
    // An engine that dies while an `evaluate` is waiting would otherwise
    // hang until the whole-game deadline.
    this.child.on("close", (code) => {
      if (!this.terminated) this.fail(`Stockfish exited with code ${code}`);
    });
    this.child.on("error", (error) => this.fail(error.message));
  }

  /** wintrchess rejects with this text as is: `rejectionError` wraps it. */
  private fail(reason: string): void {
    this.failure ??= reason;
    for (const listener of this.errors) listener(reason);
  }

  override sendCommand(command: string): void {
    if (this.failure === null) this.child.stdin?.write(`${command}\n`);
  }

  override on<EventType extends keyof EngineEvents>(
    event: EventType,
    fn: EngineEvents[EventType]
  ): void {
    if (event === "message") {
      this.messages.add(fn as EngineEvents["message"]);
      return;
    }
    const listener = fn as EngineEvents["error"];
    this.errors.add(listener);
    // wintrchess listens only while it waits for an answer: an engine that
    // died in between must still fail the next wait, not hang until the
    // whole-game deadline.
    const failure = this.failure;
    if (failure !== null) queueMicrotask(() => listener(failure));
  }

  override off<EventType extends keyof EngineEvents>(
    event: EventType,
    fn: EngineEvents[EventType]
  ): void {
    if (event === "message")
      this.messages.delete(fn as EngineEvents["message"]);
    else this.errors.delete(fn as EngineEvents["error"]);
  }

  override terminate(): void {
    this.terminated = true;
    if (!this.child.killed) this.child.kill();
  }
}

function createEngine(): Engine {
  const stockfish = createRequire(import.meta.url)("stockfish") as {
    findEngine(variant: string): string;
  };
  const enginePath = stockfish.findEngine("lite-single");
  const child = spawn(process.execPath, [enginePath], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  return new NodeEngine(child);
}

async function evaluatePositions(
  engine: Engine,
  game: ParsedGame
): Promise<EngineLine[][]> {
  await engine.uciMode();
  engine.setLineCount(LINE_COUNT);

  const lines: EngineLine[][] = [];
  for (const position of game.positions) {
    // One engine process is shared by every position: evaluations must run in sequence.
    engine.setPosition(position);
    lines.push(await engine.evaluate({ depth: SEARCH_DEPTH }));
  }
  return lines;
}

/** Stockfish, one process per game analysed. */
class StockfishService implements Service {
  /** Analyses a whole game with a single Stockfish process. */
  async analyse(game: ParsedGame): Promise<GameAnalysis> {
    const engine = createEngine();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Chess engine analysis timed out after 180s")),
        ANALYSIS_TIMEOUT_MS
      );
    });

    try {
      const lines = await Promise.race([
        evaluatePositions(engine, game),
        deadline,
      ]);
      return buildAnalysis(lines, game);
    } catch (error) {
      throw rejectionError(error);
    } finally {
      clearTimeout(timer);
      engine.terminate();
    }
  }
}

export default declareService(new StockfishService());
