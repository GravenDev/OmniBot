/** A game page URL, checked before any site reads it. */
export function gameUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid game URL: ${raw}`);
  }
  if (url.protocol !== "https:") {
    throw new Error(`Unsupported game URL: ${raw}`);
  }
  return url;
}

export function pathSegments(url: URL): string[] {
  return url.pathname.split("/").filter(Boolean);
}
