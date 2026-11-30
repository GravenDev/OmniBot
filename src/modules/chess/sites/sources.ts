import type { LiveSource } from "#modules/chess/live/types.js";

/** Each chess site's name, as members read it. */
export const SITE_NAMES = {
  lichess: "Lichess",
  chesscom: "Chess.com",
} satisfies Record<LiveSource, string>;

/** True for a game source that is a chess site, not a URL or a pasted PGN. */
export function isLiveSource(source: string): source is LiveSource {
  return Object.hasOwn(SITE_NAMES, source);
}
