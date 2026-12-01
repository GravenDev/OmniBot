import { randomUUID } from "node:crypto";
import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
} from "discord.js";
import { missingBotPermissionNames } from "#lib/discord/permissions.js";
import { declareService, type Service } from "#lib/module/service.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import type { LiveGame, LiveSnapshot } from "#modules/chess/live/types.js";
import { liveMessage } from "#modules/chess/live/views.js";
import { editable, type ChessEditMessage } from "#modules/chess/views.js";
import liveStore from "./live-store.service.js";
import { RateLimitedError } from "./site-requests.service.js";
import watcher from "./watcher.service.js";

const logger = loggerMaker("chess");

/** The board was published but the watch behind it could not be stored. */
export class WatchNotSavedError extends Error {
  constructor(cause: unknown) {
    super("The chess watch could not be saved", { cause });
    this.name = "WatchNotSavedError";
  }
}

/**
 * The message key of a failed fetch or watch. A busy site is not a wrong URL
 * or an unknown player.
 */
export function fetchErrorKey(
  error: unknown,
  source: "lichess" | "chesscom" | "url" | (string & {})
): string {
  if (error instanceof RateLimitedError) return "error.rateLimited";
  if (error instanceof WatchNotSavedError) return "live.notSaved";
  return source === "url" ? "error.url" : "error.user";
}

export interface WatchContext {
  guildId: string;
  channelId: string;
  ownerId: string;
  /** Set when the game came from a username list, to orient the board. */
  requestedPlayer?: string | undefined;
  t: TFunction;
  /** Publishes the board and returns its message, which the DB must remember. */
  send: (message: ChessEditMessage) => Promise<{
    id: string;
    edit: (message: ChessEditMessage) => Promise<unknown>;
  }>;
}

function liveGameFromSnapshot(
  snapshot: LiveSnapshot,
  context: WatchContext
): LiveGame {
  return {
    id: randomUUID(),
    source: snapshot.source,
    gameId: snapshot.gameId,
    url: snapshot.url,
    guildId: context.guildId,
    channelId: context.channelId,
    messageId: "",
    ownerId: context.ownerId,
    white: snapshot.white,
    black: snapshot.black,
    timeControl: snapshot.timeControl,
    // The account asked for stays at the bottom, whatever its colour.
    flipped: context.requestedPlayer
      ? snapshot.black.toLowerCase() === context.requestedPlayer.toLowerCase()
      : false,
    moves: snapshot.moves,
    startFen: snapshot.startFen,
    finished: snapshot.finished,
    result: snapshot.result,
  };
}

/**
 * Each watch polls a chess site every few seconds for as long as the game
 * lasts (days, for a correspondence game): a member and a server may only
 * follow so many at once.
 */
export const MAX_WATCHES_PER_MEMBER = 3;
export const MAX_WATCHES_PER_GUILD = 10;

/** Why a watch cannot start here, or its place in the limits until it runs. */
export type WatchStart = { refusal: string } | { release: () => void };

/** Watches started from `/chess watch` and the list's button. */
class WatchesService implements Service {
  /**
   * Shared by `/chess watch` and the list's "Regarder" button: both publish the
   * same public board and start the same poll, whether the interaction replies
   * to a command or follows up on a button.
   */
  async start(snapshot: LiveSnapshot, context: WatchContext): Promise<void> {
    const game = liveGameFromSnapshot(snapshot, context);
    const posted = await context.send(
      editable(await liveMessage(game, context.t, game.moves.length, false))
    );
    // A finished game is shown once and never enters the database.
    if (game.finished) return;
    let stored: LiveGame;
    try {
      stored = await liveStore.watch({ ...game, messageId: posted.id });
    } catch (err) {
      // Nothing will ever update this board and its Stop button would find no
      // watch: show it stopped rather than live for ever.
      const board = editable(
        await liveMessage(game, context.t, game.moves.length, false, true)
      );
      try {
        await posted.edit(board);
      } catch (editErr) {
        logger.warn({ err: editErr }, "Unsaved chess watch not marked stopped");
      }
      throw new WatchNotSavedError(err);
    }
    watcher.track(stored);
  }

  /**
   * Why a watch cannot start here, or a place held for it in the limits, freed
   * by `release` once its row exists or its start failed. The watcher edits the
   * public message long after the interaction token has expired: it needs to
   * see the channel, fetch its own message there and attach the redrawn board,
   * or the board would freeze.
   */
  async reserve(
    interaction: Pick<
      ChatInputCommandInteraction | ButtonInteraction,
      "guild" | "guildId" | "channel" | "user"
    >,
    t: TFunction
  ): Promise<WatchStart> {
    const { guild, guildId, channel, user } = interaction;
    if (!guild || !guildId || !channel || channel.isDMBased()) {
      return { refusal: t("error.invalid") };
    }
    const missing = await missingBotPermissionNames(
      guild,
      channel,
      ["ViewChannel", "ReadMessageHistory", "AttachFiles"],
      t
    );
    if (missing) {
      return {
        refusal: t("live.missingPermissions", { permissions: missing }),
      };
    }

    const mineWhere = { guildId, ownerId: user.id };
    // A start that writes its row and frees its place while the rows are
    // counted shows in neither count: the places held before the query are
    // counted too.
    const mineBefore = liveStore.startingCount(mineWhere);
    const guildBefore = liveStore.startingCount({ guildId });
    const [stored, guildStored] = await Promise.all([
      liveStore.countActive(mineWhere),
      liveStore.countActive({ guildId }),
    ]);
    // Counted and held without an await in between: a second click cannot
    // slip into the same place.
    const mine =
      stored + Math.max(mineBefore, liveStore.startingCount(mineWhere));
    const guildTotal =
      guildStored + Math.max(guildBefore, liveStore.startingCount({ guildId }));
    if (mine >= MAX_WATCHES_PER_MEMBER) {
      return {
        refusal: t("live.limitMember", { count: MAX_WATCHES_PER_MEMBER }),
      };
    }
    if (guildTotal >= MAX_WATCHES_PER_GUILD) {
      return {
        refusal: t("live.limitGuild", { count: MAX_WATCHES_PER_GUILD }),
      };
    }
    return { release: liveStore.reserve(guildId, user.id) };
  }
}

export default declareService(new WatchesService());
