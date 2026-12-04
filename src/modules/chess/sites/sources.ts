import type { ChessSite } from "#modules/chess/types.js";

/** Each chess site's name, as members read it. */
export const SITE_NAMES = {
  lichess: "Lichess",
  chesscom: "Chess.com",
} satisfies Record<ChessSite, string>;

/** True for a chess site's id, not a URL, a pasted PGN or another string. */
export function isChessSite(source: string): source is ChessSite {
  return Object.hasOwn(SITE_NAMES, source);
}
