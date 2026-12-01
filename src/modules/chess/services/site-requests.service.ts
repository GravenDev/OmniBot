import { declareService, type Service } from "#lib/module/service.js";
import { retryAfterMs, USER_AGENT } from "#lib/runtime/http.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";

const REQUEST_TIMEOUT_MS = 15_000;
const RATE_LIMIT_PAUSE_MS = 60_000;

/**
 * No request goes to a site before `retryAfterMs`: `fromSite` when the site
 * just answered 429, otherwise refused by the bot during an earlier pause.
 */
export class RateLimitedError extends Error {
  constructor(
    readonly retryAfterMs: number,
    readonly fromSite = false
  ) {
    super(`Rate limited for ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = "RateLimitedError";
  }
}

export interface RequestOptions {
  headers?: Record<string, string>;
  /**
   * Adds a throwaway query parameter: the sites' caches may otherwise answer
   * with a game as it was a while ago, while a watch needs its latest move.
   */
  fresh?: boolean;
}

/** The same address with a `v` parameter no cache has seen yet. */
function withCacheBuster(address: string): string {
  const url = new URL(address);
  url.searchParams.set("v", String(Date.now()));
  return url.toString();
}

/** lichess.org, chess.com: api.chess.com and www.chess.com share one limit. */
function siteOf(url: string): string {
  return new URL(url).hostname.split(".").slice(-2).join(".");
}

/**
 * One request at a time per site, as Lichess asks of API clients, and none
 * while a site's 429 pause runs: the watches and the lists of every guild
 * share the same IP, and so the same limit.
 */
class SiteRequests implements Service {
  private readonly queue = new KeyedQueue();
  private readonly pausedUntil = new Map<string, number>();

  text(
    address: string,
    { headers = {}, fresh = false }: RequestOptions = {}
  ): Promise<string> {
    const url = fresh ? withCacheBuster(address) : address;
    return this.queue.run(siteOf(url), async () => {
      const response = await this.send(url, {
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response.text();
    });
  }

  /**
   * Opens a long-lived answer, such as Lichess's game stream: the site's turn
   * is held only until the stream opens, so that a stream lasting a whole game
   * does not hold back every other request. `signal` closes it; the site may
   * take the usual time to answer, not more.
   */
  stream(address: string, signal: AbortSignal): Promise<Response> {
    return this.queue.run(siteOf(address), async () => {
      const opening = new AbortController();
      const timer = setTimeout(() => opening.abort(), REQUEST_TIMEOUT_MS);
      try {
        return await this.send(address, {
          headers: {},
          signal: AbortSignal.any([signal, opening.signal]),
        });
      } finally {
        clearTimeout(timer);
      }
    });
  }

  /** Sends one request in the site's turn; throws unless it succeeded. */
  private async send(
    url: string,
    {
      headers,
      signal,
    }: { headers: Record<string, string>; signal: AbortSignal }
  ): Promise<Response> {
    const site = siteOf(url);
    const pause = (this.pausedUntil.get(site) ?? 0) - Date.now();
    if (pause > 0) throw new RateLimitedError(pause);

    const response = await fetch(url, {
      signal,
      headers: { "User-Agent": USER_AGENT, ...headers },
    });
    if (!response.ok) {
      // Unread, a refused answer holds its connection until garbage
      // collection, while every watch keeps polling a site that is down.
      await response.body?.cancel().catch(() => undefined);
    }
    if (response.status === 429) {
      const wait = retryAfterMs(response) ?? RATE_LIMIT_PAUSE_MS;
      this.pausedUntil.set(site, Date.now() + wait);
      throw new RateLimitedError(wait, true);
    }
    if (!response.ok) {
      throw new Error(
        `Request to ${url} failed: ${response.status} ${response.statusText}`.trim()
      );
    }
    return response;
  }

  async json(
    url: string,
    { fresh = false }: Pick<RequestOptions, "fresh"> = {}
  ): Promise<unknown> {
    const headers = { Accept: "application/json" };
    return JSON.parse(await this.text(url, { headers, fresh })) as unknown;
  }
}

export default declareService(new SiteRequests());
