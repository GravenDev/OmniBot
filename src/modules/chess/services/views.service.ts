import { declareService, type Service } from "#lib/module/service.js";
import type { TFunction } from "#lib/text/i18n.js";
import type { ChessSession } from "#modules/chess/types.js";
import {
  type BoardOptions,
  type ChessMessage,
  chessView,
} from "#modules/chess/views.js";
import animations from "./animations.service.js";
import ratingEmojis from "./rating-emojis.service.js";

/**
 * The messages of a session, drawn with the rating emojis loaded and the
 * animations made in turn.
 */
class ChessViewsService implements Service {
  /** Renders the tab stored on the session, as `chessView` does. */
  chessView(
    session: ChessSession,
    t: TFunction,
    ephemeral = true,
    options: BoardOptions = {}
  ): Promise<ChessMessage> {
    return chessView(
      session,
      t,
      ratingEmojis.table(),
      ephemeral,
      options,
      animations.render
    );
  }
}

export default declareService(new ChessViewsService());
