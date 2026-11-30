import { MAX_GAMES } from "#modules/chess/sites/listing.js";

/** A Lichess game aborted or never started: over, with no result. */
export function neverPlayed(headers: Map<string, string>): boolean {
  const termination = headers.get("Termination");
  return termination === "Aborted" || termination === "No start";
}

export function newestFirst<T>(items: T[], timeOf: (item: T) => number): T[] {
  return items.toSorted((a, b) => timeOf(b) - timeOf(a)).slice(0, MAX_GAMES);
}

export function pgnBlocks(text: string): string[] {
  // A blank line also separates the headers from the movetext of one game.
  // A new header line after movetext starts the next game; an `[Event` tag
  // also does so when the previous block had headers but no movetext at all.
  const blocks: string[] = [];
  let current: string[] = [];
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    const trimmed = line.trim();
    const hasMoves = current.some((previous) => {
      const previousTrimmed = previous.trim();
      return previousTrimmed !== "" && !previousTrimmed.startsWith("[");
    });
    const hasHeaders = current.some((previous) =>
      previous.trim().startsWith("[")
    );
    if (
      trimmed.startsWith("[") &&
      hasHeaders &&
      (hasMoves || trimmed.startsWith("[Event "))
    ) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current.join("\n"));

  return blocks
    .map((block) => block.trim())
    .filter((block) => block.startsWith("["));
}
