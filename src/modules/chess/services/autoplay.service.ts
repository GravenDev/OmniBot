import { declareService, type Service } from "#lib/module/service.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("chess");

/** One ply every 5 seconds: long enough to read the move and its badge. */
export const AUTOPLAY_STEP_MS = 5_000;

/** A board playing on its own, driven by the button that started it. */
export interface AutoplayRun {
  memberId: string;
  /** Where the board sits: disabling the module there stops it. */
  guildId: string | null;
  sessionId: string;
  /**
   * When to stop: the edits go through the interaction's webhook, whose token
   * Discord accepts for 15 minutes only.
   */
  deadline: number;
  /**
   * Draws the next ply and says whether one is left. `current` turns false
   * once the run stopped, so a ply drawn meanwhile is not shown over the view
   * the member asked for.
   */
  advance(current: () => boolean): Promise<boolean>;
  /** Draws the board where it stands, with the play button back. */
  settle(): Promise<void>;
}

class AutoplayService implements Service {
  /** By member: starting an autoplay ends the member's previous one. */
  private readonly runs = new Map<string, AutoplayRun>();
  private readonly timers = new Map<AutoplayRun, NodeJS.Timeout>();
  /**
   * By session: the board's edits, autoplay's and the buttons', one at a time.
   * Each goes through its own interaction token, so Discord would not keep
   * their order otherwise, and a ply already sent could land last.
   */
  private readonly edits = new KeyedQueue();

  /**
   * Registers the run at once, so that a button pressed while its first draw
   * is on its way stops it; `first` then draws it after any edit in flight,
   * or gives false when the board has nothing left to play by then.
   */
  start(run: AutoplayRun, first: () => Promise<boolean>): Promise<void> {
    const previous = this.runs.get(run.memberId);
    if (previous) {
      this.end(previous);
      // The other board keeps its pause button otherwise; its own interaction
      // can still redraw it, once its ply in flight has landed.
      if (previous.sessionId !== run.sessionId) void this.settle(previous);
    }
    this.runs.set(run.memberId, run);
    return this.edits.run(run.sessionId, first).then(
      (started) => {
        if (!started) this.abandon(run, previous);
        // Counted from the first ply on screen, however long it took to draw;
        // a button pressed meanwhile stopped it.
        else if (this.current(run)) this.schedule(run);
      },
      (error: unknown) => {
        // The press that started it could not draw: nothing would show it play.
        this.abandon(run, previous);
        throw error;
      }
    );
  }

  /**
   * Redraws a board the member asked for: its autoplay stops now, so no ply is
   * scheduled anymore, and `task` runs once the edit in flight, if any, has
   * landed. A press answered by an error alone leaves the autoplay running.
   */
  exclusive<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    const stopped = this.runOf(sessionId);
    if (stopped) this.end(stopped);
    const done = this.edits.run(sessionId, task);
    // The redraw failed (token expired, edit refused): the board would keep
    // its pause button while nothing plays. Its own token tries once more.
    if (stopped) done.catch(() => void this.settle(stopped));
    return done;
  }

  /**
   * The module was disabled on the guild: its boards stop where they are, with
   * their play button back while the session lasts.
   */
  stopGuild(guildId: string): void {
    // A Map iterates safely past the entries it deletes.
    for (const run of this.runs.values()) {
      if (run.guildId !== guildId) continue;
      this.end(run);
      void this.settle(run);
    }
  }

  /**
   * Ends a run that never drew. Taking over the same board, it left the
   * board on pause: the previous run's token gives the play button back.
   */
  private abandon(run: AutoplayRun, previous: AutoplayRun | undefined): void {
    this.end(run);
    if (previous?.sessionId === run.sessionId) void this.settle(previous);
  }

  private runOf(sessionId: string): AutoplayRun | undefined {
    return [...this.runs.values()].find((run) => run.sessionId === sessionId);
  }

  private current(run: AutoplayRun): boolean {
    return this.runs.get(run.memberId) === run;
  }

  private end(run: AutoplayRun): void {
    clearTimeout(this.timers.get(run));
    this.timers.delete(run);
    if (this.current(run)) this.runs.delete(run.memberId);
  }

  /**
   * One timeout at a time rather than an interval: a slow edit delays the next
   * ply instead of stacking edits behind it.
   */
  private schedule(run: AutoplayRun): void {
    const timer = setTimeout(() => void this.tick(run), AUTOPLAY_STEP_MS);
    // Modules have no shutdown hook: a ply to come must not hold the process.
    timer.unref();
    this.timers.set(run, timer);
  }

  private async tick(run: AutoplayRun): Promise<void> {
    this.timers.delete(run);
    await this.edits.run(run.sessionId, () => this.step(run));
  }

  /** Runs in the session's queue: no other edit of the board lands meanwhile. */
  private async step(run: AutoplayRun): Promise<void> {
    // Stopped while waiting for its turn: the edit before it drew the board.
    if (!this.current(run)) return;
    if (Date.now() >= run.deadline) {
      this.end(run);
      await this.redrawStopped(run);
      return;
    }
    let more: boolean;
    try {
      more = await run.advance(() => this.current(run));
    } catch (error) {
      // No retry: a message that refused one edit (deleted, token expired)
      // refuses the next ones too.
      logger.warn(
        { err: error, sessionId: run.sessionId },
        "Chess autoplay stopped: the board could not be redrawn"
      );
      this.end(run);
      return;
    }
    if (!this.current(run)) return;
    if (more) this.schedule(run);
    else this.end(run);
  }

  /** Gives a stopped run's board its play button back, in the board's queue. */
  private settle(run: AutoplayRun): Promise<void> {
    return this.edits.run(run.sessionId, async () => {
      // Played again meanwhile: the new run draws the board.
      if (!this.runOf(run.sessionId)) await this.redrawStopped(run);
    });
  }

  private async redrawStopped(run: AutoplayRun): Promise<void> {
    try {
      await run.settle();
    } catch (error) {
      logger.warn(
        { err: error, sessionId: run.sessionId },
        "Chess autoplay could not redraw the board it left"
      );
    }
  }
}

export default declareService(new AutoplayService());
