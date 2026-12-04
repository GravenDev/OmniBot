import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { parseGame } from "#modules/chess/games/pgn.js";
import {
  animationPlies,
  MAX_ANIMATED_FRAMES,
  renderAnimatedBoard,
} from "./animate.js";

describe("renderAnimatedBoard", () => {
  it("renders a multi-frame animated WebP covering the requested ply range", async () => {
    const parsed = parseGame("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *");
    expect(parsed).not.toBeNull();

    // Range 2w..3w = plies 3..5 → frames for plies 2, 3, 4, 5 (4 frames)
    const buffer = await renderAnimatedBoard(
      parsed!,
      { from: 3, to: 5 },
      false
    );
    const meta = await sharp(buffer, { animated: true }).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(1024);
    expect(meta.pageHeight).toBe(1024);
    expect(meta.pages).toBe(4);
  });
});

describe("animationPlies", () => {
  it("keeps every position of a short game, the start included", () => {
    expect(animationPlies(3, undefined)).toEqual({
      plies: [0, 1, 2, 3],
      positions: 4,
    });
    expect(animationPlies(10, { from: 4, to: 6 }).plies).toEqual([3, 4, 5, 6]);
  });

  it("samples a long game down to the frame cap, first and last kept", () => {
    const { plies, positions } = animationPlies(200, undefined);
    expect(positions).toBe(201);
    expect(plies).toHaveLength(MAX_ANIMATED_FRAMES);
    expect(plies[0]).toBe(0);
    expect(plies.at(-1)).toBe(200);
  });
});
