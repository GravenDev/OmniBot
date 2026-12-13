import type { Previews } from "#lib/images/preview.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import { renderAnimatedBoard } from "./animate.js";

// The animated boards /chess sends, as WebP: compared on their frames and
// weight, the pixels of each frame being board.preview.ts's to check. A few
// moves only: every frame is a 1024×1024 board.
const game = parseGame(`[Event "Preview"]
[White "Camille"]
[Black "Yanis"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6`);
const empty = parseGame(`[Event "Preview"]
[White "Camille"]
[Black "Yanis"]

*`);

if (!game || !empty) {
  throw new Error("Invalid preview PGN");
}

export default {
  replay: () => renderAnimatedBoard(game, { from: 1, to: 4 }, false),
  // The Analyse tab: each move with its rating badge.
  analysis: () =>
    renderAnimatedBoard(game, { from: 3, to: 6 }, true, [
      "theory",
      "theory",
      "best",
      "excellent",
      "okay",
      "inaccuracy",
    ]),
  // A game without moves: a still WebP.
  "no-moves": () => renderAnimatedBoard(empty, undefined, false),
} satisfies Previews;
