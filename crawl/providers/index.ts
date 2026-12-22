import { createRateLimitedFetch } from "../libs/http";
import type { MediaType, PageAdapter } from "../types";
import { createAniListAdapter } from "./anilist/adapter";
import { createMalAdapter } from "./mal/adapter";

/**
 * builds a provider PageAdapter
 *
 * the rate limiter is composed once per provider here and shared across every
 * page of a crawl session, pacing state lives for the whole session
 *
 * @param provider - provider id from libs/consts
 * @param type - media type the adapter will crawl
 * @returns the adapter for crawl()
 * @throws {Error} on unregistered providers
 */
export function createAdapter(provider: string, type: MediaType): PageAdapter {
  switch (provider) {
    case "anilist":
      return createAniListAdapter({
        type,
        fetchImpl: createRateLimitedFetch(),
      });
    case "mal":
      // jikan-edge sustains 60/min, tenrai 120/min with a 4/s burst
      return createMalAdapter({
        type,
        edgeFetch: createRateLimitedFetch({ intervalMs: 1_000 }),
        tenraiFetch: createRateLimitedFetch({ intervalMs: 500 }),
      });
    default:
      throw new Error(`no adapter registered for provider: ${provider}`);
  }
}
