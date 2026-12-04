import sharp from "sharp";
import type { Classification } from "wintrchess/classify";
import { eachLimited } from "#lib/runtime/concurrency.js";
import { animationPlies } from "#modules/chess/moves-range.js";
import type { ParsedGame, PlyRange } from "#modules/chess/types.js";
import { renderBoard } from "./board.js";

export const STEP_DELAY_MS = 800;
export const END_HOLD_MS = 2500;
const FRAME_CONCURRENCY = 4;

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
