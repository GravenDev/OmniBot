import { declareService, type Service } from "#lib/module/service.js";
import { fetchWithRetry } from "#lib/runtime/http.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import {
  parseRollsPage,
  RngdleApiError,
  type RemoteRoll,
} from "#modules/rngdle/parsing/remote-rolls.js";
import {
  compressScoreTable,
  extractScoreTable,
  isPlausibleTable,
  type CompressedTable,
} from "#modules/rngdle/scoring/score-table.js";

const logger = loggerMaker("rngdle");

const SITE_URL = "https://www.rngdle.com";
const REQUEST_TIMEOUT_MS = 30_000;
const FIRST_PAGE_SIZE = 10;
const PAGE_SIZE = 100;
const MAX_PAGES = 100;

// The API's errors, both importable from here.
export { RngdleApiError };

export class RngdleUserNotFoundError extends Error {
  constructor(readonly username: string) {
    super(`RNGdle user not found: ${username}`);
  }
}

function request(url: string): Promise<Response> {
  return fetchWithRetry(
    url,
    {},
    {
      timeoutMs: REQUEST_TIMEOUT_MS,
      onRetry: (status, attempt, delayMs) =>
        logger.debug(
          `RNGdle request retried | status = ${status} | attempt = ${attempt} | delayMs = ${delayMs}`
        ),
    }
  );
}

class RngdleApi implements Service {
  async fetchUserRolls(
    username: string,
    since: Date | null
  ): Promise<RemoteRoll[]> {
    const rolls: RemoteRoll[] = [];
    let limit = FIRST_PAGE_SIZE;

    for (let page = 0; page < MAX_PAGES; page++) {
      const response = await request(
        `${SITE_URL}/api/users/${encodeURIComponent(username)}/rolls?limit=${limit}&offset=${rolls.length}`
      );
      if (response.status === 404) {
        throw new RngdleUserNotFoundError(username);
      }
      if (!response.ok) {
        logger.debug(
          `RNGdle API request failed | status = ${response.status} | page = ${page}`
        );
        throw new RngdleApiError(`RNGdle API responded ${response.status}`);
      }

      const { rolls: pageRolls, hasMore } = parseRollsPage(
        await response.json()
      );
      rolls.push(...pageRolls);

      const oldest = pageRolls.at(-1);
      if (!hasMore || !oldest || (since && oldest.rolledAt <= since)) {
        break;
      }
      limit = PAGE_SIZE;
    }

    return rolls;
  }

  async fetchScoreTable(): Promise<CompressedTable | null> {
    const home = await request(SITE_URL);
    if (!home.ok) {
      logger.debug(`rngdle.com home page failed | status = ${home.status}`);
      throw new RngdleApiError(`rngdle.com responded ${home.status}`);
    }
    const scripts = [
      ...(await home.text()).matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/g),
    ].map((match) => new URL(match[1]!, SITE_URL).href);

    let best: Map<number, number> | null = null;
    for (const script of scripts) {
      const response = await request(script);
      const table = response.ok
        ? extractScoreTable(await response.text())
        : null;
      if (table && (!best || table.size > best.size)) {
        best = table;
      }
    }

    const compressed = best && compressScoreTable(best);
    return compressed && isPlausibleTable(compressed) ? compressed : null;
  }
}

export default declareService(new RngdleApi());
