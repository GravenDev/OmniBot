import type { ParsedGameUrl } from "#modules/chess/sites/types.js";
import { gameUrl, pathSegments } from "#modules/chess/sites/url.js";

export function parseUrl(url: URL, raw: string): ParsedGameUrl | null {
  const host = url.hostname.toLowerCase();
  if (host !== "chess.com" && host !== "www.chess.com") return null;
  const [root, kind, id] = pathSegments(url);
  if (
    root !== "game" ||
    (kind !== "live" && kind !== "daily") ||
    !id ||
    !/^\d+$/.test(id)
  ) {
    throw new Error(`Unsupported Chess.com game URL: ${raw}`);
  }
  return { source: "chesscom", id, kind };
}

export function callbackKind(raw: string): "live" | "daily" {
  try {
    return parseUrl(gameUrl(raw), raw)?.kind ?? "live";
  } catch {
    return "live";
  }
}
