export type JsonObject = Record<string, unknown>;

/** A JSON object from a site's answer, or null for anything else. */
export function asObject(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

/** A non-blank string field of a site's answer. */
export function stringAt(value: unknown, key: string): string | null {
  const candidate = asObject(value)?.[key];
  return typeof candidate === "string" && candidate.trim() ? candidate : null;
}

/** A string from a site's answer, blank or not. */
export function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
