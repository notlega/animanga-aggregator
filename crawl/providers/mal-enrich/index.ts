import type { Config } from "@libs/config";

import { createRateLimitedFetch } from "../../libs/http";
import { createJikanClient } from "./jikan";
import { createOfficialClient } from "./official";
import { createTenraiClient } from "./tenrai";
import type { EnrichmentClient } from "./types";

/** tenrai sustained cap is 120/min, 500ms floor keeps the minute window safe */
const TENRAI_INTERVAL_MS = 500;

/** jikan public instance sustained cap is 60/min */
const JIKAN_INTERVAL_MS = 1000;

/** mal official v2 undocumented limit, community consensus ~1/s */
const MAL_INTERVAL_MS = 1000;

/**
 * builds the enrichment lanes for the current config
 *
 * tenrai and jikan run keyless, the official lane joins only when a mal
 * client id exists in config
 *
 * @param config - loaded config carrying the optional mal client id
 * @returns the active lanes
 */
export function createEnrichmentClients(config: Config): EnrichmentClient[] {
  const clients: EnrichmentClient[] = [
    createTenraiClient({
      fetchImpl: createRateLimitedFetch({ intervalMs: TENRAI_INTERVAL_MS }),
    }),
    createJikanClient({
      fetchImpl: createRateLimitedFetch({ intervalMs: JIKAN_INTERVAL_MS }),
    }),
  ];

  const clientId = config.providers.mal?.clientId;

  if (clientId !== undefined) {
    clients.push(
      createOfficialClient({
        fetchImpl: createRateLimitedFetch({ intervalMs: MAL_INTERVAL_MS }),
        clientId,
      }),
    );
  }

  return clients;
}
