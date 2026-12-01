const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// The first pieces that fit in `budget` UTF-16 units.
function fit(pieces: Iterable<string>, budget: number): string {
  let kept = "";
  for (const piece of pieces) {
    if (kept.length + piece.length > budget) break;
    kept += piece;
  }
  return kept;
}

// An emoji, a flag or a keycap: never cut, only kept whole or dropped.
const EMOJI = /^\p{RGI_Emoji}/v;

// What fits in `budget` UTF-16 units, cut between what a reader sees as one
// character: never inside an emoji, a flag or a family. A first character
// longer than the budget alone (a letter or a sign under hundreds of accents)
// is cut between code points rather than dropped; an emoji that long is dropped.
function prefix(text: string, budget: number): string {
  const kept = fit(charactersOf(text), budget);
  if (kept) return kept;
  const [first = ""] = charactersOf(text);
  return EMOJI.test(first) ? "" : fit(first, budget);
}

// Lazily, so that a cut near the start reads no further.
function* charactersOf(text: string): Generator<string> {
  for (const { segment } of graphemes.segment(text)) yield segment;
}

function opensSpoiler(text: string): boolean {
  return text.split("||").length % 2 === 0;
}

/**
 * `text` cut to `limit` UTF-16 units, ending with "…", for plain text such as
 * a thread or channel name, where Markdown shows as typed.
 */
export function truncatePlain(text: string, limit: number): string {
  return text.length <= limit ? text : `${prefix(text, limit - 1)}…`;
}

export function truncate(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const kept = prefix(text, limit - 1);
  if (!opensSpoiler(kept)) {
    return `${kept}…`;
  }
  const shorter = prefix(text, limit - 3);
  return opensSpoiler(shorter) ? `${shorter}||…` : `${shorter}…`;
}

/**
 * A text as a Markdown quote, one `> ` per line: discord.js's `quote` only
 * quotes the first.
 */
export function quoteEachLine(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

// What starts a line of heading, small text or quote, stacked (`> -# `).
const LINE_MARKUP = /^[ \t]*(?:(?:#{1,3}|-#|>{1,3})[ \t]+)+/gm;

/**
 * A text without what starts its headings, small text and quotes: once its
 * lines are joined, or drawn on an image, those marks would show as typed.
 */
export function stripLineMarkup(text: string): string {
  return text.replace(LINE_MARKUP, "");
}
