import { createHash, randomBytes } from "node:crypto";
import httpService, {
  type HttpRouteRequest,
  type HttpRouteResponse,
} from "#core/http/services/http.service.js";
import { declareService, type Service } from "#lib/module/service.js";
import { chesscomOAuthConfig, lichessOAuthClientId } from "#lib/runtime/env.js";
import { USER_AGENT } from "#lib/runtime/http.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { ChessPlatform } from "#modules/chess/types.js";
import accountStore from "./account.service.js";

const logger = loggerMaker("chess");

const STATE_TTL_MS = 10 * 60_000;
const MAX_PENDING_STATES = 500;
const OAUTH_TIMEOUT_MS = 10_000;

const LICHESS_CALLBACK_PATH = "/oauth/chess/lichess/callback";
const CHESSCOM_CALLBACK_PATH = "/oauth/chess/chesscom/callback";

const LICHESS_AUTHORIZE_URL = "https://lichess.org/oauth";
const LICHESS_TOKEN_URL = "https://lichess.org/api/token";
const LICHESS_ACCOUNT_URL = "https://lichess.org/api/account";

const CHESSCOM_AUTHORIZE_URL = "https://oauth.chess.com/authorize";
const CHESSCOM_TOKEN_URL = "https://oauth.chess.com/token";
const CHESSCOM_USERINFO_URL = "https://oauth.chess.com/userinfo";

interface PendingAuthorization {
  userId: string;
  platform: ChessPlatform;
  codeVerifier: string;
  locale: string;
  expiresAt: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function base64Url(buffer: Buffer): string {
  return buffer.toString("base64url");
}

function createPkce(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderHtmlPage(
  title: string,
  message: string,
  ok: boolean,
  lang: "fr" | "en"
): string {
  const accent = ok ? "#57F287" : "#ED4245";
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #1e1f22; color: #f2f3f5; display: grid; place-items: center; min-height: 100vh; }
  main { background: #2b2d31; border-top: 4px solid ${accent}; border-radius: 12px; padding: 28px 32px; max-width: 420px; box-shadow: 0 8px 24px rgba(0,0,0,.35); text-align: center; }
  h1 { margin: 0 0 12px; font-size: 1.25rem; }
  p { margin: 0; color: #b5bac1; line-height: 1.5; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
</main>
</body>
</html>`;
}

function platformDisplayName(platform: ChessPlatform): string {
  return platform === "lichess" ? "Lichess" : "Chess.com";
}

function resultPage(
  locale: string,
  ok: boolean,
  platform: ChessPlatform,
  username?: string
): HttpRouteResponse {
  const isFr = locale.toLowerCase().startsWith("fr");
  const lang = isFr ? "fr" : "en";
  const site = platformDisplayName(platform);
  if (ok && username) {
    return {
      status: 200,
      body: renderHtmlPage(
        isFr ? "Compte lié" : "Account linked",
        isFr
          ? `Ton compte ${site} (${username}) est maintenant lié à Discord. Tu peux fermer cet onglet.`
          : `Your ${site} account (${username}) is now linked to Discord. You can close this tab.`,
        true,
        lang
      ),
    };
  }
  return {
    status: 400,
    body: renderHtmlPage(
      isFr ? "Liaison échouée" : "Linking failed",
      isFr
        ? `La liaison avec ${site} a expiré ou a été refusée. Relance /chess compte sur Discord.`
        : `Linking with ${site} expired or was cancelled. Run /chess account again on Discord.`,
      false,
      lang
    ),
  };
}

/**
 * Manages OAuth2 PKCE linking for Lichess and Chess.com. Only verifies the
 * account username and discards the OAuth access token immediately.
 */
class ChessOAuthService implements Service {
  private readonly pending = new Map<string, PendingAuthorization>();

  callbackPath(platform: ChessPlatform): string {
    return platform === "lichess"
      ? LICHESS_CALLBACK_PATH
      : CHESSCOM_CALLBACK_PATH;
  }

  isConfigured(platform: ChessPlatform): boolean {
    if (!httpService.isListening()) return false;
    if (!httpService.callbackUrl(this.callbackPath(platform))) return false;
    if (platform === "chesscom") return chesscomOAuthConfig() !== undefined;
    return true;
  }

  registerRoutes(): void {
    httpService.registerRoute(LICHESS_CALLBACK_PATH, (req) =>
      this.handleCallback("lichess", req)
    );
    httpService.registerRoute(CHESSCOM_CALLBACK_PATH, (req) =>
      this.handleCallback("chesscom", req)
    );
  }

  /** Creates a one-time OAuth2 authorization URL, or `null` when unconfigured. */
  createAuthorizationUrl(
    userId: string,
    platform: ChessPlatform,
    locale: string
  ): string | null {
    if (!httpService.isListening()) return null;
    const redirectUri = httpService.callbackUrl(this.callbackPath(platform));
    if (!redirectUri) return null;
    const chesscomConfig =
      platform === "chesscom" ? chesscomOAuthConfig() : undefined;
    if (platform === "chesscom" && !chesscomConfig) return null;

    this.pruneExpired();
    for (const [existingState, existing] of this.pending) {
      if (existing.userId === userId && existing.platform === platform) {
        this.pending.delete(existingState);
      }
    }
    if (this.pending.size >= MAX_PENDING_STATES) {
      const oldest = this.pending.keys().next().value;
      if (oldest) this.pending.delete(oldest);
    }

    const state = base64Url(randomBytes(24));
    const { verifier, challenge } = createPkce();
    this.pending.set(state, {
      userId,
      platform,
      codeVerifier: verifier,
      locale,
      expiresAt: Date.now() + STATE_TTL_MS,
    });

    if (platform === "lichess") {
      const url = new URL(LICHESS_AUTHORIZE_URL);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", lichessOAuthClientId());
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("code_challenge_method", "S256");
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("state", state);
      return url.toString();
    }

    const url = new URL(CHESSCOM_AUTHORIZE_URL);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", chesscomConfig!.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "openid profile");
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("state", state);
    return url.toString();
  }

  async handleCallback(
    platform: ChessPlatform,
    request: HttpRouteRequest
  ): Promise<HttpRouteResponse> {
    const state = request.url.searchParams.get("state") ?? "";
    const code = request.url.searchParams.get("code");
    const error = request.url.searchParams.get("error");

    const entry = this.pending.get(state);
    this.pending.delete(state);

    if (
      entry?.platform !== platform ||
      entry.expiresAt < Date.now() ||
      error ||
      !code
    ) {
      return resultPage(entry?.locale ?? "en", false, platform);
    }

    const redirectUri = httpService.callbackUrl(this.callbackPath(platform));
    if (!redirectUri) {
      return resultPage(entry.locale, false, platform);
    }

    try {
      const username =
        platform === "lichess"
          ? await this.verifyLichess(code, entry.codeVerifier, redirectUri)
          : await this.verifyChesscom(code, entry.codeVerifier, redirectUri);
      if (!username) {
        return resultPage(entry.locale, false, platform);
      }
      await accountStore.link(entry.userId, platform, username, true);
      return resultPage(entry.locale, true, platform, username);
    } catch (err) {
      logger.error(
        { err },
        `Chess OAuth callback failed | platform = ${platform}`
      );
      return resultPage(entry.locale, false, platform);
    }
  }

  private async verifyLichess(
    code: string,
    codeVerifier: string,
    redirectUri: string
  ): Promise<string | null> {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
      client_id: lichessOAuthClientId(),
    });
    const tokenRes = await fetch(LICHESS_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
      },
      body,
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    });
    if (!tokenRes.ok) {
      logger.warn(
        `Chess OAuth token exchange failed | platform = lichess | status = ${tokenRes.status}`
      );
      await tokenRes.body?.cancel().catch(() => undefined);
      return null;
    }
    const tokenData = asRecord(await tokenRes.json());
    const accessToken = nonEmptyString(tokenData?.["access_token"]);
    if (!accessToken) return null;

    try {
      const accountRes = await fetch(LICHESS_ACCOUNT_URL, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
      });
      if (!accountRes.ok) {
        logger.warn(
          `Chess OAuth account lookup failed | platform = lichess | status = ${accountRes.status}`
        );
        await accountRes.body?.cancel().catch(() => undefined);
        return null;
      }
      const account = asRecord(await accountRes.json());
      return (
        nonEmptyString(account?.["username"]) ??
        nonEmptyString(account?.["id"]) ??
        null
      );
    } finally {
      // Best-effort revocation so no 1-year token lingers on the user's account.
      void fetch(LICHESS_TOKEN_URL, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
      })
        .then((res) => {
          if (!res.ok) {
            logger.warn(
              `Chess OAuth token revocation failed | platform = lichess | status = ${res.status}`
            );
          }
          return res.body?.cancel().catch(() => undefined);
        })
        .catch((err: unknown) => {
          logger.warn({ err }, "Chess OAuth token revocation errored");
        });
    }
  }

  private async verifyChesscom(
    code: string,
    codeVerifier: string,
    redirectUri: string
  ): Promise<string | null> {
    const config = chesscomOAuthConfig();
    if (!config) return null;

    const params = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
      client_id: config.clientId,
    });
    if (config.clientSecret) {
      params.set("client_secret", config.clientSecret);
    }
    const tokenRes = await fetch(CHESSCOM_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
      },
      body: params,
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    });
    if (!tokenRes.ok) {
      logger.warn(
        `Chess OAuth token exchange failed | platform = chesscom | status = ${tokenRes.status}`
      );
      await tokenRes.body?.cancel().catch(() => undefined);
      return null;
    }
    const tokenData = asRecord(await tokenRes.json());
    const accessToken = nonEmptyString(tokenData?.["access_token"]);
    if (!accessToken) return null;

    const userRes = await fetch(CHESSCOM_USERINFO_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    });
    if (!userRes.ok) {
      logger.warn(
        `Chess OAuth userinfo lookup failed | platform = chesscom | status = ${userRes.status}`
      );
      await userRes.body?.cancel().catch(() => undefined);
      return null;
    }
    const user = asRecord(await userRes.json());
    return (
      nonEmptyString(user?.["preferred_username"]) ??
      nonEmptyString(user?.["username"]) ??
      null
    );
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [state, entry] of this.pending) {
      if (entry.expiresAt <= now) {
        this.pending.delete(state);
      }
    }
  }
}

export default declareService(new ChessOAuthService());
