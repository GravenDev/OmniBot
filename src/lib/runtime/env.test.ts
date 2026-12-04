import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  chesscomOAuthConfig,
  devGuildId,
  httpPort,
  isDevMode,
  lichessOAuthClientId,
  publicUrl,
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

describe("HTTP and OAuth env helpers", () => {
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
  });

  it("parses PUBLIC_URL and HTTP_PORT", () => {
    delete process.env["PUBLIC_URL"];
    delete process.env["HTTP_PORT"];
    expect(publicUrl()).toBeUndefined();
    expect(httpPort()).toBe(3000);

    process.env["PUBLIC_URL"] = "https://oauth.example.com";
    process.env["HTTP_PORT"] = "8080";
    expect(publicUrl()?.origin).toBe("https://oauth.example.com");
    expect(httpPort()).toBe(8080);

    process.env["HTTP_PORT"] = "99999";
    expect(httpPort()).toBeUndefined();
    process.env["HTTP_PORT"] = "abc";
    expect(httpPort()).toBeUndefined();
  });

  it("reads Lichess and Chess.com OAuth credentials", () => {
    delete process.env["LICHESS_OAUTH_CLIENT_ID"];
    delete process.env["CHESSCOM_OAUTH_CLIENT_ID"];
    delete process.env["CHESSCOM_OAUTH_CLIENT_SECRET"];

    expect(lichessOAuthClientId()).toBe("omnibot");
    expect(chesscomOAuthConfig()).toBeUndefined();

    process.env["LICHESS_OAUTH_CLIENT_ID"] = "custom-id";
    process.env["CHESSCOM_OAUTH_CLIENT_ID"] = "cc-id";
    expect(lichessOAuthClientId()).toBe("custom-id");
    expect(chesscomOAuthConfig()).toEqual({ clientId: "cc-id" });

    process.env["CHESSCOM_OAUTH_CLIENT_SECRET"] = "cc-sec";
    expect(chesscomOAuthConfig()).toEqual({
      clientId: "cc-id",
      clientSecret: "cc-sec",
    });
  });
});
