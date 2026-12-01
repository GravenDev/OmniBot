import { declareService, type Service } from "#lib/module/service.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { backoff } from "#modules/chess/live/polling.js";
import { ndjsonLines } from "#modules/chess/sites/lichess/ndjson.js";
import requests, { RateLimitedError } from "./site-requests.service.js";

const logger = loggerMaker("chess");

/**
 * Lichess accepts no more than 8 game streams at once from one address: a
 * couple stay free for the streams of a bot restarting before the old ones
 * closed. A watch past this many is polled, as without a stream.
 */
export const MAX_STREAMS = 6;
const REOPEN_DELAY_MS = 5_000;
const REOPEN_DELAY_CAP_MS = 5 * 60_000;
const MAX_REOPEN_STEPS = 6;

/**
 * Lichess's game stream (`/api/stream/game/{id}`) for each watched Lichess
 * game: a line at each move played, and a last one when the game ends, just
 * before Lichess closes it. The watcher takes a line as a doorbell and reads
 * the game again through the export, which carries every move and the result,
 * instead of polling it every few seconds.
 */
class LichessStreams implements Service {
  /** The streams opened or opening, one per watch: they take the slots. */
  private readonly open = new Map<string, AbortController>();
  /** The streams Lichess answered, for the watcher to poll them less often. */
  private readonly connected = new Set<string>();
  /** Drops in a row with no move between them, to wait longer each time. */
  private readonly drops = new Map<string, number>();
  private readonly reopenAt = new Map<string, number>();

  /** True while the watch's stream is open and reading moves. */
  has(id: string): boolean {
    return this.connected.has(id);
  }

  /**
   * Opens the watch's stream unless it is open already, every slot is taken
   * or it dropped too recently. `ring` is called at each move, and when a
   * stream Lichess had opened closes: the game may have ended.
   */
  ensure(id: string, gameId: string, ring: () => void): void {
    if (this.open.has(id) || this.open.size >= MAX_STREAMS) return;
    if ((this.reopenAt.get(id) ?? 0) > Date.now()) return;
    const controller = new AbortController();
    this.open.set(id, controller);
    void this.listen(id, gameId, controller, ring);
  }

  /** Closes the stream of a watch that is no longer followed. */
  close(id: string): void {
    this.open.get(id)?.abort();
    this.open.delete(id);
    this.connected.delete(id);
    this.drops.delete(id);
    this.reopenAt.delete(id);
  }

  /**
   * For the watcher's `stopAll`, which only tests call: modules have no
   * shutdown hook, and the process's exit closes the connections.
   */
  closeAll(): void {
    // A Map tolerates deleting the entry being visited.
    for (const id of this.open.keys()) this.close(id);
    this.drops.clear();
    this.reopenAt.clear();
  }

  private async listen(
    id: string,
    gameId: string,
    controller: AbortController,
    ring: () => void
  ): Promise<void> {
    const { signal } = controller;
    let answered = false;
    let pauseMs = 0;
    /** Refused by the bot during a pause: no stream was even asked for. */
    let ownPause = false;
    try {
      const response = await requests.stream(
        `https://lichess.org/api/stream/game/${encodeURIComponent(gameId)}`,
        signal
      );
      if (signal.aborted) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      answered = true;
      this.connected.add(id);
      // A body-less answer ends at once, like a stream Lichess closed.
      if (response.body) await this.readMoves(id, response.body, signal, ring);
    } catch (err) {
      if (err instanceof RateLimitedError) {
        pauseMs = err.retryAfterMs;
        ownPause = !err.fromSite;
      } else if (!signal.aborted) {
        logger.debug(
          { err },
          `Lichess game stream failed | gameId = ${gameId}`
        );
      }
    }
    // Closed by `close`: the watch is gone, its slot already given back.
    if (signal.aborted || this.open.get(id) !== controller) return;
    this.open.delete(id);
    this.connected.delete(id);
    if (ownPause) {
      // Never sent, as the site is paused: no drop, the pause is all there
      // is to wait.
      this.reopenAt.set(id, Date.now() + pauseMs);
    } else {
      // A 429 Lichess answered counts as a drop: refusing a 9th stream after
      // a restart, it would otherwise re-pause the whole site every minute.
      const drops = (this.drops.get(id) ?? 0) + 1;
      this.drops.set(id, drops);
      const delay = backoff(REOPEN_DELAY_MS, drops, {
        capMs: REOPEN_DELAY_CAP_MS,
        steps: MAX_REOPEN_STEPS,
      });
      this.reopenAt.set(id, Date.now() + Math.max(delay, pauseMs));
    }
    if (answered) ring();
  }

  private async readMoves(
    id: string,
    body: ReadableStream<Uint8Array>,
    signal: AbortSignal,
    ring: () => void
  ): Promise<void> {
    let first = true;
    for await (const _line of ndjsonLines(body, signal)) {
      // The first line describes the game as it stands, not a new move.
      if (first) {
        first = false;
        continue;
      }
      this.drops.delete(id);
      ring();
    }
  }
}

export default declareService(new LichessStreams());
