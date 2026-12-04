import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";

silenceLogs();

const mocks = vi.hoisted(() => ({
  isListening: vi.fn(() => true),
  callbackUrl: vi.fn((path: string) => `https://bot.example.com${path}`),
  registerRoute: vi.fn(() => vi.fn()),
  link: vi.fn(async () => undefined),
}));

vi.mock("#core/http/services/http.service.js", () => ({
  default: {
    isListening: mocks.isListening,
    callbackUrl: mocks.callbackUrl,
    registerRoute: mocks.registerRoute,
  },
}));
vi.mock("./account.service.js", () => ({
  default: { link: mocks.link },
}));

import oauthService from "./oauth.service.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ChessOAuthService", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isListening.mockReturnValue(true);
    mocks.callbackUrl.mockImplementation(
      (path: string) => `https://bot.example.com${path}`
    );
    delete process.env["CHESSCOM_OAUTH_CLIENT_ID"];
    delete process.env["CHESSCOM_OAUTH_CLIENT_SECRET"];
    delete process.env["LICHESS_OAUTH_CLIENT_ID"];
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("reports configuration based on HTTP server and provider credentials", () => {
    expect(oauthService.isConfigured("lichess")).toBe(true);
    expect(oauthService.isConfigured("chesscom")).toBe(false);

    process.env["CHESSCOM_OAUTH_CLIENT_ID"] = "cid";
    expect(oauthService.isConfigured("chesscom")).toBe(true);

    mocks.isListening.mockReturnValue(false);
    expect(oauthService.isConfigured("lichess")).toBe(false);
  });

  it("registers both OAuth callback routes", () => {
    oauthService.registerRoutes();
    expect(mocks.registerRoute).toHaveBeenCalledWith(
      "/oauth/chess/lichess/callback",
      expect.any(Function)
    );
    expect(mocks.registerRoute).toHaveBeenCalledWith(
      "/oauth/chess/chesscom/callback",
      expect.any(Function)
    );
  });

  it("creates a Lichess PKCE authorization URL and completes the callback", async () => {
    const authUrl = oauthService.createAuthorizationUrl(
      "user-1",
      "lichess",
      "fr"
    );
    expect(authUrl).not.toBeNull();
    const parsed = new URL(authUrl!);
    expect(parsed.origin).toBe("https://lichess.org");
    const state = parsed.searchParams.get("state");
    expect(state).toBeTruthy();

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok-1" }))
      .mockResolvedValueOnce(jsonResponse({ username: "Magnus" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const res = await oauthService.handleCallback("lichess", {
      url: new URL(
        `https://bot.example.com/oauth/chess/lichess/callback?code=abc&state=${state}`
      ),
      raw: {} as never,
    });

    expect(res.status).toBe(200);
    expect(res.body).toContain("Magnus");
    expect(res.body).toContain('lang="fr"');
    expect(mocks.link).toHaveBeenCalledWith(
      "user-1",
      "lichess",
      "Magnus",
      true
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("completes a Chess.com callback and falls back cleanly on failures", async () => {
    process.env["CHESSCOM_OAUTH_CLIENT_ID"] = "cid";
    process.env["CHESSCOM_OAUTH_CLIENT_SECRET"] = "csec";
    const authUrl = oauthService.createAuthorizationUrl(
      "user-2",
      "chesscom",
      "en"
    );
    const state = new URL(authUrl!).searchParams.get("state");

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok-2" }))
      .mockResolvedValueOnce(jsonResponse({ preferred_username: "Hikaru" }));

    const ok = await oauthService.handleCallback("chesscom", {
      url: new URL(
        `https://bot.example.com/oauth/chess/chesscom/callback?code=xyz&state=${state}`
      ),
      raw: {} as never,
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toContain("Hikaru");
    expect(mocks.link).toHaveBeenCalledWith(
      "user-2",
      "chesscom",
      "Hikaru",
      true
    );

    // Replaying the consumed state fails cleanly.
    const replay = await oauthService.handleCallback("chesscom", {
      url: new URL(
        `https://bot.example.com/oauth/chess/chesscom/callback?code=xyz&state=${state}`
      ),
      raw: {} as never,
    });
    expect(replay.status).toBe(400);
  });

  it("returns 400 when token exchange or account lookup fails", async () => {
    const authUrl = oauthService.createAuthorizationUrl(
      "user-3",
      "lichess",
      "en"
    );
    const state = new URL(authUrl!).searchParams.get("state");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("bad", { status: 400 })
    );

    const res = await oauthService.handleCallback("lichess", {
      url: new URL(
        `https://bot.example.com/oauth/chess/lichess/callback?code=bad&state=${state}`
      ),
      raw: {} as never,
    });
    expect(res.status).toBe(400);
    expect(mocks.link).not.toHaveBeenCalled();
  });

  it("returns 400 when account lookup throws or returns non-200", async () => {
    const authUrl = oauthService.createAuthorizationUrl(
      "user-4",
      "lichess",
      "en"
    );
    const state = new URL(authUrl!).searchParams.get("state");

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok-4" }))
      .mockResolvedValueOnce(new Response("err", { status: 500 }))
      .mockResolvedValueOnce(new Response("err", { status: 500 }));

    const res = await oauthService.handleCallback("lichess", {
      url: new URL(
        `https://bot.example.com/oauth/chess/lichess/callback?code=c&state=${state}`
      ),
      raw: {} as never,
    });
    expect(res.status).toBe(400);
  });
});
