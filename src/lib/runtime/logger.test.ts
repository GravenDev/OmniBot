import { afterEach, describe, expect, it, vi } from "vitest";

describe("logger level", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    ["warn", "warn"],
    ["silent", "silent"],
    ["loud", "info"],
    [undefined, "info"],
  ])("LOG_LEVEL %j gives %j outside development", async (value, level) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LOG_LEVEL", value);
    // The module binds console's methods to the logger: put them back after.
    const saved = { ...console };
    try {
      const { default: logger } = await import("./logger.js");
      expect(logger.level).toBe(level);
    } finally {
      Object.assign(console, saved);
    }
  });
});
