import type {
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "discord.js";
import { NO_MENTIONS_REPLY } from "#lib/discord/mentions.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import type { TFunction } from "#lib/text/i18n.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import { playerSide, requestedPlayerOf } from "#modules/chess/ratings.js";
import store from "#modules/chess/services/session.service.js";
import type {
  ChessSession,
  GameSummary,
  ParsedGame,
} from "#modules/chess/types.js";

export type ChessInteraction =
  | MessageComponentInteraction
  | ModalSubmitInteraction;

/**
 * The session behind a button, for its owner only. It changes nothing: a
 * handler that redraws the board stops its autoplay through
 * `autoplay.exclusive`.
 */
export async function ownedSession(
  interaction: ChessInteraction,
  id: string,
  t: TFunction
): Promise<ChessSession | null> {
  const session = store.get(id);
  if (!session) {
    await replyEphemeral(interaction, t("error.expired"));
    return null;
  }
  if (session.ownerId !== interaction.user.id) {
    await replyEphemeral(
      interaction,
      t("error.notOwner", { user: `<@${session.ownerId}>` }),
      NO_MENTIONS_REPLY
    );
    return null;
  }
  return session;
}

/**
 * A board session on one game. For username requests there is no side
 * option: the colour of the requested account, which may change from game to
 * game, is the side reported, and that account sits at the bottom; the flip
 * button can still turn the board around afterwards.
 */
export function openBoard(
  owner: Pick<ChessSession, "ownerId" | "mode" | "side" | "requestedPlayers">,
  game: GameSummary,
  parsed: ParsedGame
): ChessSession {
  const requestedPlayer = requestedPlayerOf(owner, game);
  const played = playerSide(game, requestedPlayer);
  return store.create(owner.ownerId, owner.mode, played ?? owner.side, [game], {
    ...(requestedPlayer && {
      requestedPlayers: { [game.source]: requestedPlayer },
    }),
    parsed,
    flipped: played === "black",
  });
}

/**
 * Opens a game of a list on a session of its own. Every published board keeps
 * its game: picking another one from the same list opens another session
 * instead of swapping the game under a board already posted.
 */
export function openGame(
  list: ChessSession,
  index: number
): ChessSession | null {
  const game = list.games[index];
  const parsed = game && parseGame(game.pgn);
  return game && parsed ? openBoard(list, game, parsed) : null;
}

/**
 * Applies `patch` to `session` (via the store when still present, or directly
 * when evicted) and bumps its monotonic UI revision counter.
 */
export function applyPatch(
  session: ChessSession,
  patch: Partial<ChessSession>
): ChessSession {
  const prev = session.revision ?? 0;
  const updated =
    store.update(session.id, patch) ?? Object.assign(session, patch);
  updated.revision = prev + 1;
  return updated;
}
