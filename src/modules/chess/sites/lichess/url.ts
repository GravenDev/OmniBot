import type { ParsedGameUrl } from "#modules/chess/sites/types.js";
import { pathSegments } from "#modules/chess/sites/url.js";

function lichessGameSegment(segments: string[]): string | undefined {
  if (segments[0] !== "game") return segments[0];
  return segments[1] === "export" ? segments[2] : segments[1];
}

export function parseUrl(url: URL, raw: string): ParsedGameUrl | null {
  const host = url.hostname.toLowerCase();
  if (host !== "lichess.org" && host !== "www.lichess.org") return null;
  const segment = lichessGameSegment(pathSegments(url));
  // Lichess also shares 12-character "full IDs"; the API only accepts their
  // first 8 characters, the last 4 being the browser's board orientation.
  // Other paths (`/tournament/…`, `/analysis/…`) are not games: reject them
  // before spending a request on the export endpoint.
  if (!segment || !/^[A-Za-z0-9]{8}(?:[A-Za-z0-9]{4})?$/.test(segment)) {
    throw new Error(`Unsupported Lichess game URL: ${raw}`);
  }
  return { source: "lichess", id: segment.slice(0, 8) };
}
