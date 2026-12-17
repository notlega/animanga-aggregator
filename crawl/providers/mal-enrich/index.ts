import { createRateLimitedFetch } from "../../libs/http";
import { createJikanClient } from "./jikan";
import { createTenraiClient } from "./tenrai";
import type { EnrichmentClient } from "./types";

/** tenrai sustained cap is 120/min, 500ms floor keeps the minute window safe */
const TENRAI_INTERVAL_MS = 500;

/** jikan public instance sustained cap is 60/min */
const JIKAN_INTERVAL_MS = 1000;

/**
 * builds the enrichment lanes for the current run
 *
 * both lanes run keyless
 *
 * @returns the active lanes
 */
export function createEnrichmentClients(): EnrichmentClient[] {
  return [
    createTenraiClient({
      fetchImpl: createRateLimitedFetch({ intervalMs: TENRAI_INTERVAL_MS }),
    }),
    createJikanClient({
      fetchImpl: createRateLimitedFetch({ intervalMs: JIKAN_INTERVAL_MS }),
    }),
  ];
}
