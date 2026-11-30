import { speedOf } from "#modules/chess/speed.js";

/** The faster the clock, the more often the feed is checked. */
export function pollInterval(timeControl: string): number {
  const speed = speedOf(timeControl);
  if (speed === "bullet" || speed === "blitz") return 5_000;
  if (speed === "courte" || speed === "rapide") return 10_000;
  return 30_000;
}

/**
 * The wait after `failures` failures in a row: `baseMs`, doubled at each
 * failure up to `steps` times, never more than `capMs`.
 */
export function backoff(
  baseMs: number,
  failures: number,
  { capMs, steps }: { capMs: number; steps: number }
): number {
  return Math.min(capMs, baseMs * 2 ** Math.min(failures - 1, steps));
}
