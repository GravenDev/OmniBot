import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { parseGame } from "#modules/chess/games/pgn.js";
import { renderAnimatedBoard } from "./animate.js";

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
