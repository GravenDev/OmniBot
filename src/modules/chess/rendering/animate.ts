import sharp from "sharp";
import type { Classification } from "wintrchess/classify";
import { eachLimited } from "#lib/runtime/concurrency.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import type { ParsedGame, PlyRange } from "#modules/chess/types.js";
import { renderBoard } from "./board.js";

export const STEP_DELAY_MS = 800;
export const END_HOLD_MS = 2500;
const FRAME_CONCURRENCY = 4;
const MAX_ANIMATED_FRAMES = 120;
const MAX_QUEUED_ANIMATIONS = 4;
// Animated WebP encoding expands all frames into a single RGBA strip (~500 MB
// at 120×1024×1024): serialize renders so concurrent requests cannot OOM, and
// cap the queue so requests do not pile up past Discord's interaction TTL.
const renderQueue = new KeyedQueue();
let queuedAnimations = 0;

/**
 * Renders an animated WebP replaying `range` (inclusive 1-based plies) at
 * 1024×1024. Frame 0 is the position right before `range.from` so the first
 * move of the selection is visibly played. When `ratings` is provided (Analyse
 * tab), each move carries its classification badge.
 */
export function renderAnimatedBoard(
  game: ParsedGame,
  range: PlyRange | undefined,
  flipped: boolean,
  ratings?: readonly Classification[]
): Promise<Buffer> {
  if (queuedAnimations >= MAX_QUEUED_ANIMATIONS) {
    return Promise.reject(new Error("Animation queue is full"));
  }
  queuedAnimations += 1;
  return renderQueue
    .run("animate", () => encodeAnimatedBoard(game, range, flipped, ratings))
    .finally(() => {
      queuedAnimations -= 1;
    });
}

async function encodeAnimatedBoard(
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

  const from = Math.max(1, Math.min(range?.from ?? 1, total));
  const to = Math.max(from, Math.min(range?.to ?? total, total));
  const allPlies: number[] = [];
  for (let ply = from - 1; ply <= to; ply++) {
    allPlies.push(ply);
  }
  const plies =
    allPlies.length <= MAX_ANIMATED_FRAMES
      ? allPlies
      : Array.from({ length: MAX_ANIMATED_FRAMES }, (_, index) => {
          const sampled = Math.round(
            (index * (allPlies.length - 1)) / (MAX_ANIMATED_FRAMES - 1)
          );
          return allPlies[sampled]!;
        });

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
