import sharp from "sharp";
import type { Classification } from "wintrchess/classify";
import { eachLimited } from "#lib/runtime/concurrency.js";
import type { ParsedGame, PlyRange } from "#modules/chess/types.js";
import { renderBoard } from "./board.js";

export const STEP_DELAY_MS = 800;
export const END_HOLD_MS = 2500;
const FRAME_CONCURRENCY = 4;

/** Frames an animation holds at most: longer selections are sampled. */
export const MAX_ANIMATED_FRAMES = 120;

/**
 * Positions an animation of `range` (inclusive 1-based plies, whole game when
 * undefined) shows: the one before its first move, then one per move, sampled
 * evenly down to `MAX_ANIMATED_FRAMES` with the first and last kept.
 * `positions` counts them all, before sampling.
 */
export function animationPlies(
  total: number,
  range: PlyRange | undefined
): { plies: number[]; positions: number } {
  const from = Math.max(1, Math.min(range?.from ?? 1, total));
  const to = Math.max(from, Math.min(range?.to ?? total, total));
  const all = Array.from(
    { length: to - from + 2 },
    (_, index) => from - 1 + index
  );
  const plies =
    all.length <= MAX_ANIMATED_FRAMES
      ? all
      : Array.from(
          { length: MAX_ANIMATED_FRAMES },
          (_, index) =>
            all[
              Math.round((index * (all.length - 1)) / (MAX_ANIMATED_FRAMES - 1))
            ]!
        );
  return { plies, positions: all.length };
}

/** Draws an animated board; `AnimationsService.render` queues the calls. */
export type AnimationRenderer = typeof renderAnimatedBoard;

/**
 * Renders an animated WebP replaying `range` (inclusive 1-based plies) at
 * 1024×1024. Frame 0 is the position right before `range.from` so the first
 * move of the selection is visibly played. When `ratings` is provided (Analyse
 * tab), each move carries its classification badge.
 */
export async function renderAnimatedBoard(
  game: ParsedGame,
  range: PlyRange | undefined,
  flipped: boolean,
  ratings?: readonly Classification[]
): Promise<Buffer> {
  const total = game.steps.length;
  if (total === 0) {
    const single = await renderBoard(game, 0, flipped);
    return sharp(single).webp({ quality: 80 }).toBuffer();
  }

  const { plies } = animationPlies(total, range);

  const frames = Array.from<Buffer>({ length: plies.length });
  await eachLimited(
    plies.map((ply, index) => ({ ply, index })),
    FRAME_CONCURRENCY,
    async ({ ply, index }) => {
      const rating = ply > 0 ? ratings?.[ply - 1] : undefined;
      frames[index] = await renderBoard(game, ply, flipped, rating);
    }
  );

  const delay = frames.map((_, index) =>
    index === frames.length - 1 ? END_HOLD_MS : STEP_DELAY_MS
  );

  return sharp(frames, { join: { animated: true } })
    .webp({ quality: 80, loop: 0, delay, effort: 3 })
    .toBuffer();
}
