import { describe, expect, it } from "vitest";
import { extractWords } from "./release-words.js";

const HEADER =
  "ortho\tphon\tlemme\tcgram\tgenre\tnombre\tfreqlemfilms2\tfreqlemlivres";
const row = (...cells: (string | number)[]) => cells.join("\t");

const LEXIQUE = [
  HEADER,
  row("vodka", "", "vodka", "NOM", "f", "s", 1, 5),
  row("vodkas", "", "vodka", "NOM", "f", "p", 1, 5),
  row("lynx", "", "lynx", "NOM", "m", "", 1, 3),
  row("chose", "", "chose", "NOM", "f", "s", 900, 900),
  row("diachorèse", "", "diachorèse", "NOM", "f", "s", 0, 0.01),
  row("après-midi", "", "après-midi", "NOM", "m", "s", 1, 5),
  row("Paris", "", "Paris", "NOM", "m", "s", 1, 5),
  row("lourd", "", "lourd", "NOM", "m", "s", 1, 5),
  row("lourd", "", "lourd", "ADJ", "m", "s", 1, 30),
  row("lourde", "", "lourd", "ADJ", "f", "s", 1, 30),
  row("enfant", "", "enfant", "NOM", "m", "s", 1, 5),
  row("enfant", "", "enfant", "NOM", "f", "s", 1, 5),
  row("raton", "", "raton", "NOM", "m", "s", 1, 5),
  row("berceur", "", "berceur", "ADJ", "m", "s", 1, 2),
  row("berceuse", "", "berceur", "ADJ", "f", "s", 1, 2),
  row("turc", "", "turc", "ADJ", "m", "s", 1, 2),
  row("turque", "", "turc", "ADJ", "f", "s", 1, 2),
  row("fréquent", "", "fréquent", "ADJ", "m", "s", 1, 2),
  row("seul", "", "seul", "ADJ", "m", "s", 1, 2),
  row("magique", "", "magique", "ADJ", "", "s", 1, 9),
  row("magiques", "", "magique", "ADJ", "", "p", 1, 9),
  row("fougueux", "", "fougueux", "ADJ", "m", "", 1, 3),
  row("fougueuse", "", "fougueux", "ADJ", "f", "s", 1, 3),
].join("\n");

describe("extractWords", () => {
  const words = extractWords(LEXIQUE, new Set(["raton", "turc"]));

  it("keeps the singular nouns of one gender, books' middle frequencies", () => {
    expect(words.nouns).toEqual([
      ["lynx", "m"],
      ["vodka", "f"],
    ]);
  });

  it("keeps the adjectives with their feminine, one form for both genders or both numbers included, none excluded", () => {
    expect(words.adjectives).toEqual([
      ["berceur", "berceuse"],
      ["fougueux", "fougueuse"],
      ["magique", "magique"],
    ]);
  });
});
