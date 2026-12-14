import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkEnvironment,
  databaseUrl,
  devGuildId,
  discordToken,
  isDevMode,
  logLevelSetting,
  uptimeKumaPushUrl,
} from "./env.js";

describe("isDevMode", () => {
  const original = process.env["NODE_ENV"];

  beforeEach(() => {
    delete process.env["NODE_ENV"];
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env["NODE_ENV"];
    } else {
      process.env["NODE_ENV"] = original;
    }
  });

  it("is true when NODE_ENV is development", () => {
    process.env["NODE_ENV"] = "development";
    expect(isDevMode()).toBe(true);
  });

  it.each(["production", "test", ""])(
    "is false when NODE_ENV is %j",
    (value) => {
      process.env["NODE_ENV"] = value;
      expect(isDevMode()).toBe(false);
    }
  );

  it("is false when NODE_ENV is unset", () => {
    expect(isDevMode()).toBe(false);
  });
});

describe("devGuildId", () => {
  const original = process.env["DEV_GUILD_ID"];

  afterEach(() => {
    if (original === undefined) {
      delete process.env["DEV_GUILD_ID"];
    } else {
      process.env["DEV_GUILD_ID"] = original;
    }
  });

  it("returns the DEV_GUILD_ID value", () => {
    process.env["DEV_GUILD_ID"] = "123456789";
    expect(devGuildId()).toBe("123456789");
  });

  it("returns undefined when DEV_GUILD_ID is unset", () => {
    delete process.env["DEV_GUILD_ID"];
    expect(devGuildId()).toBeUndefined();
  });
});

describe("uptimeKumaPushUrl", () => {
  const original = process.env["UPTIME_KUMA_PUSH_URL"];

  afterEach(() => {
    if (original === undefined) {
      delete process.env["UPTIME_KUMA_PUSH_URL"];
    } else {
      process.env["UPTIME_KUMA_PUSH_URL"] = original;
    }
  });

  it("parses an http(s) URL", () => {
    process.env["UPTIME_KUMA_PUSH_URL"] =
      "https://kuma.example/api/push/t?status=up&msg=OK&ping=";
    expect(uptimeKumaPushUrl()?.pathname).toBe("/api/push/t");
  });

  it.each(["", "not a url", "ftp://kuma.example/api/push/t", "javascript:x"])(
    "is undefined for %j",
    (value) => {
      process.env["UPTIME_KUMA_PUSH_URL"] = value;
      expect(uptimeKumaPushUrl()).toBeUndefined();
    }
  );

  it("is undefined when unset", () => {
    delete process.env["UPTIME_KUMA_PUSH_URL"];
    expect(uptimeKumaPushUrl()).toBeUndefined();
  });
});

describe("checkEnvironment", () => {
  const log = () => ({ fatal: vi.fn(), warn: vi.fn() });

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DISCORD_TOKEN", "token");
    vi.stubEnv("DATABASE_URL", "postgresql://db");
    vi.stubEnv("DEV_GUILD_ID", undefined);
    vi.stubEnv("UPTIME_KUMA_PUSH_URL", undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("passes when every required variable is set, without the probe", () => {
    const l = log();
    expect(checkEnvironment(l)).toBe(true);
    expect(l.fatal).not.toHaveBeenCalled();
    expect(l.warn).not.toHaveBeenCalled();
  });

  it("names every missing or empty variable in one message", () => {
    vi.stubEnv("DISCORD_TOKEN", undefined);
    vi.stubEnv("DATABASE_URL", "");
    const l = log();
    expect(checkEnvironment(l)).toBe(false);
    expect(l.fatal).toHaveBeenCalledTimes(1);
    expect(l.fatal.mock.calls[0]![0]).toContain(
      "variables = DISCORD_TOKEN, DATABASE_URL"
    );
  });

  it("requires DEV_GUILD_ID in development only", () => {
    expect(checkEnvironment(log())).toBe(true);
    vi.stubEnv("NODE_ENV", "development");
    const l = log();
    expect(checkEnvironment(l)).toBe(false);
    expect(l.fatal.mock.calls[0]![0]).toContain("DEV_GUILD_ID");
    vi.stubEnv("DEV_GUILD_ID", "123");
    expect(checkEnvironment(log())).toBe(true);
  });

  it("reports an invalid probe URL without stopping the bot", () => {
    vi.stubEnv("UPTIME_KUMA_PUSH_URL", "not a url");
    const l = log();
    expect(checkEnvironment(l)).toBe(true);
    expect(l.warn).toHaveBeenCalledTimes(1);
    vi.stubEnv("UPTIME_KUMA_PUSH_URL", "https://kuma.example/api/push/t");
    const ok = log();
    expect(checkEnvironment(ok)).toBe(true);
    expect(ok.warn).not.toHaveBeenCalled();
  });

  it("never logs a value", () => {
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("UPTIME_KUMA_PUSH_URL", "ftp://secret-token@kuma.example");
    const l = log();
    checkEnvironment(l);
    vi.stubEnv("DATABASE_URL", "postgresql://db");
    checkEnvironment(l);
    const logged = [...l.fatal.mock.calls, ...l.warn.mock.calls].flat().join();
    expect(logged).not.toContain("token");
    expect(logged).not.toContain("secret");
  });
});

describe("variables read as set", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["DISCORD_TOKEN", discordToken],
    ["DATABASE_URL", databaseUrl],
    ["LOG_LEVEL", logLevelSetting],
  ] as const)("%s", (name, read) => {
    vi.stubEnv(name, "value");
    expect(read()).toBe("value");
    vi.stubEnv(name, undefined);
    expect(read()).toBeUndefined();
  });
});
