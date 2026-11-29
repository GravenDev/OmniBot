/** How far back, and how many games, a player's list goes. */
export const GAME_WINDOW_DAYS = 30;
export const MAX_GAMES = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The period a player's list covers, in milliseconds, ending now. */
export function listWindow(): { since: number; until: number } {
  const until = Date.now();
  return { since: until - GAME_WINDOW_DAYS * DAY_MS, until };
}
