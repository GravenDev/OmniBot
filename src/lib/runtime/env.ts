/**
 * Whether the bot is running in development mode.
 *
 * Enabled when `NODE_ENV` is set to `development` (see the `dev` npm script).
 * Production runs (`start`) leave it unset, so dev-only features stay off.
 */
export function isDevMode(): boolean {
  return process.env["NODE_ENV"] === "development";
}

/**
 * In development, the guild where core commands are registered instantly
 * (instead of globally, which can take ~1h to propagate). Validated as required
 * at startup in dev mode (see bootstrap/validate-env-vars.ts).
 */
export function devGuildId(): string | undefined {
  return process.env["DEV_GUILD_ID"];
}

function parseHttpUrl(raw: string | undefined): URL | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Optional push URL of an Uptime Kuma monitor, when it is a valid http(s) URL.
 * Unset, empty or invalid: the bot runs without monitoring (an invalid one is
 * reported at startup, see bootstrap/validate-env-vars.ts). Secret, since its
 * token is enough to report a status: never log it.
 */
export function uptimeKumaPushUrl(): URL | undefined {
  return parseHttpUrl(process.env["UPTIME_KUMA_PUSH_URL"]);
}

/**
 * Optional public base URL where the bot's HTTP server is reachable (e.g. for
 * OAuth callbacks). Unset or invalid: the HTTP server does not start and OAuth
 * linking stays disabled.
 */
export function publicUrl(): URL | undefined {
  return parseHttpUrl(process.env["PUBLIC_URL"]);
}

const DEFAULT_HTTP_PORT = 3000;

/**
 * Port the optional HTTP server binds to when `PUBLIC_URL` is configured.
 * Defaults to 3000 when unset; returns `undefined` when set to an invalid port.
 */
export function httpPort(): number | undefined {
  const raw = process.env["HTTP_PORT"]?.trim();
  if (!raw) return DEFAULT_HTTP_PORT;
  if (!/^\d+$/.test(raw)) return undefined;
  const port = Number(raw);
  return port >= 1 && port <= 65535 ? port : undefined;
}

/** Lichess OAuth2 PKCE client_id (defaults to `"omnibot"`). */
export function lichessOAuthClientId(): string {
  return process.env["LICHESS_OAUTH_CLIENT_ID"]?.trim() || "omnibot";
}

interface ChesscomOAuthConfig {
  clientId: string;
  clientSecret?: string;
}

/**
 * Optional Chess.com OAuth2 credentials. Unset: Chess.com account linking
 * stays disabled.
 */
export function chesscomOAuthConfig(): ChesscomOAuthConfig | undefined {
  const clientId = process.env["CHESSCOM_OAUTH_CLIENT_ID"]?.trim();
  if (!clientId) return undefined;
  const clientSecret = process.env["CHESSCOM_OAUTH_CLIENT_SECRET"]?.trim();
  return clientSecret ? { clientId, clientSecret } : { clientId };
}
