import { RESTJSONErrorCodes, type Client } from "discord.js";
import configService from "#core/config/services/config.service.js";
import moduleService from "#core/guild-modules/services/module.service.js";
import { isApiError } from "#lib/discord/errors.js";
import type { Module } from "#lib/module/module.js";
import { declareService, type Service } from "#lib/module/service.js";
import { presentGuilds } from "#lib/runtime/guild-loop.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { backoff } from "#modules/chess/live/polling.js";
import type { LiveGame, LiveSnapshot } from "#modules/chess/live/types.js";
import { liveMessage } from "#modules/chess/live/views.js";
import { editable } from "#modules/chess/views.js";
import store from "./live-store.service.js";
import { RateLimitedError } from "./site-requests.service.js";
import sites from "./sites.service.js";

const logger = loggerMaker("chess");

const RETRY_DELAY_MS = 10_000;
/** A failing watch waits twice as long at each failure, 4 times, 5 min at most. */
const BACKOFF = { capMs: 5 * 60_000, steps: 4 };
const RESUME_SPACING_MS = 1_000;
/**
 * A game whose stream is open is read when the stream announces a move: the
 * poll is then only a fallback, for a stream that would stall unnoticed.
 */
const STREAM_FALLBACK_MS = 30_000;
/**
 * Reads triggered by a move are spaced this far apart in each channel, moves
 * announced faster being read together: Discord allows about five edits every
 * five seconds in a channel, and a bullet game goes faster, two games in one
 * channel faster still. The timers' polls do not wait their turn, and the gap
 * is counted from the start of a read; discord.js queues the edits Discord
 * refuses with a 429 anyway.
 */
const MIN_READ_GAP_MS = 2_000;

/** The public message can no longer be shown: the watch has nothing to edit. */
const GONE = [
  RESTJSONErrorCodes.UnknownChannel,
  RESTJSONErrorCodes.UnknownMessage,
  RESTJSONErrorCodes.MissingAccess,
  // The board is an attachment: without Attach Files it cannot be redrawn.
  RESTJSONErrorCodes.MissingPermissions,
  RESTJSONErrorCodes.InvalidActionOnArchivedThread,
] as const;

/**
 * A watch whose feed or message keeps failing for this long is given up: a
 * game deleted from the site, a feed changed for good, a message the bot can
 * no longer edit. A rate limit is the bot's own doing and never counts.
 */
const GIVE_UP_AFTER_MS = 2 * 60 * 60_000;
/** Two failures hours apart are no outage: the run must also be this long. */
const GIVE_UP_AFTER_FAILURES = 10;

function longEnough(failures: { count: number; since: number }): boolean {
  return (
    failures.count >= GIVE_UP_AFTER_FAILURES &&
    Date.now() - failures.since >= GIVE_UP_AFTER_MS
  );
}

type EditOutcome = "edited" | "gone" | "stopped";

interface Failures {
  count: number;
  since: number;
}

class LiveWatcher implements Service {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /**
   * The game each waiting timer will poll, and when, for a stream's ring.
   * `firm` marks a wait a ring must not shorten: a site's rate limit, the
   * retry of a failed cleanup.
   */
  private readonly waiting = new Map<
    string,
    { game: LiveGame; due: number; firm: boolean }
  >();
  /**
   * The earliest a stream's ring may read a game of each channel: the reads
   * triggered by a move are spaced per channel, as Discord limits the edits
   * per channel. `by` is the watch whose ring took the last turn, for
   * `forget` to give it back.
   */
  private readonly nextReadIn = new Map<string, { at: number; by?: string }>();
  /** Watches whose stream rang during a poll, whose answer may predate it. */
  private readonly rang = new Set<string>();
  /**
   * The watches this watcher runs. A poll waiting on the feed has no timer:
   * `forget` drops the id from here, so that poll ends instead of editing the
   * message and re-arming a watch someone stopped.
   */
  private readonly tracked = new Set<string>();
  private readonly polling = new Set<string>();
  /** Ids forgotten while `resume` reads the stored watches. */
  private readonly forgottenDuringResume = new Set<string>();
  private resuming = 0;
  private readonly feedFailures = new Map<string, Failures>();
  private readonly editFailures = new Map<string, Failures>();
  /**
   * One edit of a watch's message at a time: an edit already sent when Stop
   * is clicked would otherwise land after the "stopped" board and show the
   * watch as live again.
   */
  private readonly edits = new KeyedQueue();
  /** The moves each watch's message shows, for the Stop button's last board. */
  private readonly shown = new Map<string, string[]>();
  private client: Client | null = null;
  private module: Module | null = null;

  attach(client: Client, module: Module): void {
    this.client = client;
    this.module = module;
  }

  /** Called once the public message exists and the watch is in the database. */
  track(game: LiveGame): void {
    this.tracked.add(game.id);
    this.schedule(game, this.intervalOf(game));
  }

  /** How long until the next poll of a watch nothing rings for. */
  private intervalOf(game: LiveGame): number {
    const site = sites.siteOf(game.source);
    return site.moveStream?.has(game.id)
      ? STREAM_FALLBACK_MS
      : site.pollInterval(game.timeControl);
  }

  /**
   * A move was played, or the stream closed: reads the game as soon as the
   * channel's last read is far enough behind, or right after the read in
   * progress. A ring is never lost: the read it waits for shows every move.
   */
  private ring(id: string): void {
    if (!this.tracked.has(id)) return;
    // A failing feed or message keeps its backoff: a move does not fix it.
    if (this.feedFailures.has(id) || this.editFailures.has(id)) return;
    if (this.polling.has(id)) {
      this.rang.add(id);
      return;
    }
    const next = this.waiting.get(id);
    // The next poll reads every move announced until then.
    if (!next || next.firm) return;
    const now = Date.now();
    const channel = next.game.channelId;
    const at = Math.max(now, this.nextReadIn.get(channel)?.at ?? 0);
    if (at >= next.due) return;
    this.schedule(next.game, at - now);
    // Taken now: another watch of the channel ringing meanwhile reads after.
    this.nextReadIn.set(channel, { at: at + MIN_READ_GAP_MS, by: id });
  }

  /** A read of the channel now: its next ring-driven read waits the gap. */
  private readIn(channel: string): void {
    const now = Date.now();
    this.dropSpentTurns(now);
    const at = now + MIN_READ_GAP_MS;
    const reserved = this.nextReadIn.get(channel);
    if (!reserved || reserved.at <= at) this.nextReadIn.set(channel, { at });
  }

  /** Spent turns are dropped, so channels with no watch left go away. */
  private dropSpentTurns(now: number): void {
    for (const [channel, { at }] of this.nextReadIn) {
      if (at <= now) this.nextReadIn.delete(channel);
    }
  }

  /** Gives back the turn a forgotten watch's ring took and did not read. */
  private releaseTurn(id: string): void {
    const channel = this.waiting.get(id)?.game.channelId;
    const turn =
      channel === undefined ? undefined : this.nextReadIn.get(channel);
    if (channel !== undefined && turn?.by === id) {
      this.nextReadIn.set(channel, { at: turn.at - MIN_READ_GAP_MS });
    }
    this.dropSpentTurns(Date.now());
  }

  /** Picks up stored watches after a restart or a missed timer. */
  async resume(): Promise<number> {
    if (!this.client || !this.module) return 0;
    this.resuming++;
    try {
      const guildIds = presentGuilds(
        this.client,
        await moduleService.getActivatedGuildIds(this.module.id),
        { action: "resume the chess watches", logger }
      ).map((guild) => guild.id);
      const games = (await store.active(guildIds)).filter(
        // A watch already waiting, or polling right now, is running already;
        // one stopped while the rows were read must stay stopped.
        (game) =>
          !this.timers.has(game.id) &&
          !this.polling.has(game.id) &&
          !this.forgottenDuringResume.has(game.id)
      );
      games.forEach((game, index) => {
        // A resumed watch starts fresh: a past outage must not keep its long
        // backoff after the bot restarts or the timer was missed.
        this.feedFailures.delete(game.id);
        this.editFailures.delete(game.id);
        this.tracked.add(game.id);
        this.schedule(game, index * RESUME_SPACING_MS);
      });
      return games.length;
    } finally {
      if (--this.resuming === 0) this.forgottenDuringResume.clear();
    }
  }

  /**
   * Forgets every watch, between tests: modules have no shutdown hook, and
   * the streams close with the process.
   */
  stopAll(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.waiting.clear();
    this.nextReadIn.clear();
    this.rang.clear();
    for (const stream of sites.moveStreams) stream.closeAll();
    this.tracked.clear();
    this.shown.clear();
    this.feedFailures.clear();
    this.editFailures.clear();
  }

  private schedule(game: LiveGame, delayMs: number, firm = false): void {
    clearTimeout(this.timers.get(game.id));
    this.waiting.delete(game.id);
    if (!this.tracked.has(game.id)) return;
    this.waiting.set(game.id, { game, due: Date.now() + delayMs, firm });
    this.timers.set(
      game.id,
      setTimeout(() => {
        this.polling.add(game.id);
        void this.poll(game)
          .catch((err: unknown) =>
            logger.error(
              { err },
              `Chess live poll failed | gameId = ${game.id}`
            )
          )
          .finally(() => {
            this.polling.delete(game.id);
            if (this.rang.delete(game.id)) this.ring(game.id);
          });
      }, delayMs)
    );
  }

  /** Counts one more failure and returns the run: how many, since when. */
  private failed(failures: Map<string, Failures>, id: string): Failures {
    const current = failures.get(id) ?? { count: 0, since: Date.now() };
    const next = { count: current.count + 1, since: current.since };
    failures.set(id, next);
    return next;
  }

  private async poll(game: LiveGame): Promise<void> {
    this.timers.delete(game.id);
    this.waiting.delete(game.id);
    this.readIn(game.channelId);
    const site = sites.siteOf(game.source);
    // Opened at the first poll, and again at a later one once a dropped
    // stream's wait is over or a slot is free. A game polled no more often
    // than the fallback gains nothing from it: a classical or correspondence
    // game would hold one of the few slots for hours or days.
    if (site.pollInterval(game.timeControl) < STREAM_FALLBACK_MS) {
      site.moveStream?.ensure(game.id, game.gameId, () => this.ring(game.id));
    }
    let snapshot: LiveSnapshot | null = null;
    let failure: unknown;
    try {
      snapshot = await site.liveGame(game.gameId, game.url);
      if (!snapshot) failure = new Error("The feed does not show the game");
    } catch (err) {
      failure = err;
    }
    // Stopped while the feed answered: nothing to show, nothing to re-arm.
    if (!this.tracked.has(game.id)) return;
    // A failure is retried at the site's own pace: the stream's 30 s fallback
    // would freeze a bullet board, as a failure keeps the rings away.
    const cadence = site.pollInterval(game.timeControl);

    if (failure instanceof RateLimitedError) {
      // The site asked the bot to slow down: wait as long as it said.
      this.schedule(game, Math.max(cadence, failure.retryAfterMs), true);
      return;
    }
    if (!snapshot) {
      await this.feedFailed(game, cadence, failure);
      return;
    }
    this.feedFailures.delete(game.id);
    await this.show(game, snapshot, cadence);
  }

  private async feedFailed(
    game: LiveGame,
    cadence: number,
    failure: unknown
  ): Promise<void> {
    const failures = this.failed(this.feedFailures, game.id);
    logger.warn(
      { err: failure },
      `Chess live feed unreachable | gameId = ${game.id} | failures = ${failures.count}`
    );
    if (longEnough(failures)) {
      await this.stop(game, "feed unavailable", true);
      return;
    }
    // Keep polling with backoff: a temporary outage must not leave the board
    // frozen until the hourly resume task happens to pick the watch up.
    this.schedule(game, backoff(cadence, failures.count, BACKOFF));
  }

  /** Redraws the message when the feed moved on, then polls again. */
  private async show(
    game: LiveGame,
    snapshot: LiveSnapshot,
    cadence: number
  ): Promise<void> {
    const changed = snapshot.moves.join(" ") !== game.moves.join(" ");
    const justFinished = snapshot.finished && !game.finished;
    const updated: LiveGame = {
      ...game,
      moves: snapshot.moves,
      finished: snapshot.finished,
      result: snapshot.result,
    };

    if (changed || justFinished) {
      if (!(await this.update(game, updated, cadence, justFinished))) return;
    }
    if (snapshot.finished) return;
    // The message shows `updated` now, saved or not: going on from it keeps a
    // failed save from redrawing the same board at every poll. After the
    // read: a stream that opened meanwhile slows the polls down.
    this.schedule(updated, this.intervalOf(game));
  }

  /** Edits the message to `updated`; false when the watch must not go on. */
  private async update(
    game: LiveGame,
    updated: LiveGame,
    cadence: number,
    justFinished: boolean
  ): Promise<boolean> {
    let outcome: EditOutcome;
    try {
      outcome = await this.editMessage(updated);
    } catch (err) {
      await this.editFailed(game, cadence, err);
      return false;
    }
    if (outcome === "stopped") return false;
    if (outcome === "gone") {
      // Deleted message or channel, or the bot lost access: retrying
      // would poll the feed for ever with nothing left to show it on.
      await this.stop(game, "message gone");
      return false;
    }
    this.editFailures.delete(game.id);
    if (justFinished) {
      // The last move may have ended the game, but a resignation or a
      // timeout may not: show the result first, then forget the watch.
      await this.stop(game, "game finished");
      return false;
    }
    return this.saveMoves(updated);
  }

  private async editFailed(
    game: LiveGame,
    cadence: number,
    err: unknown
  ): Promise<void> {
    const failures = this.failed(this.editFailures, game.id);
    logger.error(
      { err },
      `Chess watch update failed | gameId = ${game.id} | failures = ${failures.count}`
    );
    if (longEnough(failures)) {
      await this.stop(game, "message cannot be edited");
      return;
    }
    // Never sooner than the feed's own interval (15 s for Chess.com).
    this.schedule(
      game,
      Math.max(cadence, backoff(RETRY_DELAY_MS, failures.count, BACKOFF))
    );
  }

  /**
   * Saves the moves the message now shows, so that a restart resumes from
   * them. False when the watch was stopped meanwhile; a failed save is only
   * logged, as the next move saves the whole list again.
   */
  private async saveMoves(game: LiveGame): Promise<boolean> {
    try {
      if (await store.setMoves(game.id, game.moves)) return true;
      this.forget(game.id);
      return false;
    } catch (err) {
      logger.error(
        { err },
        `Chess watch moves not saved | gameId = ${game.id}`
      );
      return true;
    }
  }

  /**
   * Removes the watch and forgets its timers; a failure is retried. `show`
   * marks the message as stopped first, for a watch given up while its
   * message still looks live.
   */
  private async stop(
    game: LiveGame,
    reason: string,
    show = false
  ): Promise<void> {
    try {
      await store.unwatch(game.id);
    } catch (err) {
      logger.error({ err }, `Chess watch cleanup failed | gameId = ${game.id}`);
      this.schedule(
        game,
        Math.max(RETRY_DELAY_MS, this.intervalOf(game)),
        true
      );
      return;
    }
    this.forget(game.id);
    // Only now: drawn before a failed delete, the retried poll could bring
    // the board back to life.
    if (show) {
      await this.editMessage(game, true).catch((err: unknown) =>
        logger.warn(
          { err },
          `Chess watch not marked stopped | gameId = ${game.id}`
        )
      );
    }
    logger.info(
      `Chess watch stopped | gameId = ${game.id} | reason = ${reason}`
    );
  }

  /**
   * Forgets a watch the Stop button removed and draws its stopped board once
   * the edits already sent are done, so that "stopped" is the last board
   * shown, with the moves the message showed: the row read by the button may
   * lag one move behind an edit in flight.
   */
  async stopShown(
    game: LiveGame,
    draw: (shown: LiveGame) => Promise<unknown>
  ): Promise<void> {
    const drawn = this.edits.run(game.id, async () => {
      const moves = this.shown.get(game.id) ?? game.moves;
      await draw({ ...game, moves });
    });
    this.forget(game.id);
    await drawn;
  }

  /** Cancels a watch's timer, for one removed outside the poll loop. */
  forget(id: string): void {
    this.tracked.delete(id);
    if (this.resuming > 0) this.forgottenDuringResume.add(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.releaseTurn(id);
    this.waiting.delete(id);
    this.rang.delete(id);
    // No connection is kept open for a game nobody follows any more.
    for (const stream of sites.moveStreams) stream.close(id);
    this.feedFailures.delete(id);
    this.editFailures.delete(id);
    // Behind any edit in flight and the Stop button's board, which read it.
    void this.edits.run(id, async () => {
      if (!this.tracked.has(id)) this.shown.delete(id);
    });
  }

  /**
   * "gone" when the public message can never be edited again, "stopped" when
   * the watch was stopped while its board was drawn; any other failure
   * throws, so that the edit is retried with a backoff.
   */
  private async editMessage(
    game: LiveGame,
    stopped = false
  ): Promise<EditOutcome> {
    if (!this.client || !this.module) throw new Error("Watcher not attached");
    try {
      const channel = await this.client.channels.fetch(game.channelId);
      if (!channel?.isTextBased() || !("messages" in channel)) return "gone";
      const message = await channel.messages.fetch(game.messageId);
      const config = await configService.getConfigForModuleIn(
        this.module,
        game.guildId
      );
      const board = editable(
        await liveMessage(game, config.t, game.moves.length, false, stopped)
      );
      return await this.edits.run(game.id, async (): Promise<EditOutcome> => {
        // The Stop button may have shown "stopped" while this board was drawn.
        if (!stopped && !this.tracked.has(game.id)) return "stopped";
        await message.edit(board);
        if (!stopped) this.shown.set(game.id, game.moves);
        return "edited";
      });
    } catch (err) {
      if (isApiError(err, ...GONE)) return "gone";
      throw err;
    }
  }
}

export default declareService(new LiveWatcher());
