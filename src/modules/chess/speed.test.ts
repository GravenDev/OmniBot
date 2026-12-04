import { describe, expect, it } from "vitest";
import { formatTimeControl, speedOf } from "./speed.js";

describe("chess speed", () => {
  it("derives a speed from the base clock", () => {
    expect(speedOf("0+1")).toBe("bullet");
    expect(speedOf("180+2")).toBe("blitz");
    expect(speedOf("600+5")).toBe("courte");
    expect(speedOf("1800+0")).toBe("rapide");
    expect(speedOf("3600+0")).toBe("classique");
    expect(speedOf("")).toBe("classique");
  });

  it("trusts the API speed when given", () => {
    expect(speedOf("1800+0", "daily")).toBe("classique");
    expect(speedOf("?", "bullet")).toBe("bullet");
  });

  const t = ((key: string, options?: { count?: number }) =>
    `${key}:${options?.count}`) as never;

  it("formats seconds as minutes, preserving fractional clocks", () => {
    expect(formatTimeControl("180+2", t)).toBe("3+2");
    expect(formatTimeControl("600+0", t)).toBe("10");
    expect(formatTimeControl("90+2", t)).toBe("1m30s+2");
    expect(formatTimeControl("30+0", t)).toBe("30s");
    expect(formatTimeControl("0+1", t)).toBe("0+1");
    expect(formatTimeControl("", t)).toBe("?");
  });

  it("counts a Chess.com daily game in days per move, not minutes", () => {
    // Chess.com writes a daily game as one move per so many seconds.
    expect(formatTimeControl("1/259200", t)).toBe("clock.days:3");
    expect(formatTimeControl("1/86400", t)).toBe("clock.days:1");
  });
});
