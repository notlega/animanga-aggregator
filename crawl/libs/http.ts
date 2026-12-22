import type { FetchLike } from "../types";

/**
 * provider pacing floors, measured 2026-12
 *
 * | provider | intervalMs | limit             | source                        |
 * | -------- | ---------- | ----------------- | ----------------------------- |
 * | anilist  | 2100       | 30/min degraded   | x-ratelimit-limit header      |
 * | anilist  | 700        | 90/min restored   | docs.anilist.co rate limiting |
 * | mal      | 1000       | undocumented ~1/s | community consensus           |
 * | anidb    | 2000       | 1 req / 2 s hard  | wiki.anidb.net http api       |
 * | mangadex | 250        | 5/s global        | api.mangadex.org docs         |
 *
 * floors not targets. a 429 backs off further via Retry-After, or the 429
 * fallback backoff below when the edge omits the header (cloudflare and
 * nginx fronting proxies do)
 */
export interface RateLimitOptions {
  /** pacing floor between request starts in ms */
  intervalMs?: number;

  /** 429 retries per request before the response is returned as-is */
  maxRetries?: number;

  /** replaces timers so tests can advance a fake clock */
  sleep?: (ms: number) => Promise<void>;

  /** replaces Date.now for deterministic pacing */
  now?: () => number;

  /** replaces globalThis.fetch in tests */
  fetchImpl?: FetchLike;
}

/** wait 30s, then 60s, capped at 120s, when no Retry-After header exists */
const NO_HEADER_BACKOFF_MS = 30_000;
const BACKOFF_CAP_MS = 120_000;

/**
 * builds a rate limited fetch
 *
 * token bucket pacing at intervalMs, honours Retry-After on 429 and retries up
 * to maxRetries before returning the 429 response as-is
 *
 * @param options - all optional
 * @returns a fetch compatible fn matching the globalThis.fetch signature
 */
export function createRateLimitedFetch(
  options: RateLimitOptions = {},
): FetchLike {
  const intervalMs = options.intervalMs ?? 2100;
  const maxRetries = options.maxRetries ?? 2;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const doFetch = options.fetchImpl ?? ((url, init) => fetch(url, init));

  let nextAllowedAt = 0;

  return async (url, init = {}) => {
    let attempt = 0;

    for (;;) {
      // reserve the slot before sleeping, concurrent callers collapse into
      // one burst when the reservation happens after the wait instead
      const startAt = Math.max(nextAllowedAt, now());

      nextAllowedAt = startAt + intervalMs;

      if (startAt > now()) {
        await sleep(startAt - now());
      }

      let response: Response;

      try {
        response = await doFetch(url, init);
      } catch (error) {
        // network level failure (dns, tls, socket), no response to inspect
        // retry with the same fallback backoff, rethrow once retries run out
        if (attempt >= maxRetries) {
          throw error;
        }

        await sleep(
          Math.min(NO_HEADER_BACKOFF_MS * 2 ** attempt, BACKOFF_CAP_MS),
        );
        attempt += 1;

        continue;
      }

      if (response.status === 429 && attempt < maxRetries) {
        const retryAfter = Number(response.headers.get("Retry-After") ?? "0");
        const backoffMs = Math.min(
          NO_HEADER_BACKOFF_MS * 2 ** attempt,
          BACKOFF_CAP_MS,
        );

        await sleep(retryAfter > 0 ? retryAfter * 1000 : backoffMs);
        attempt += 1;

        continue;
      }

      return response;
    }
  };
}

/**
 * passes 2xx through, throws on anything else with a body excerpt for diagnosis
 *
 * @param response - the response to check
 * @returns the same response for chaining
 * @throws {Error} "HTTP <status> <statusText> - <body excerpt>"
 */
export async function ensureOk(response: Response): Promise<Response> {
  if (!response.ok) {
    const body = await response.text();

    throw new Error(
      `HTTP ${response.status} ${response.statusText || "error"} - ` +
        `${body.replace(/\s+/g, " ").slice(0, 200)}`,
    );
  }

  return response;
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
