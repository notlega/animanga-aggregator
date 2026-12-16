import { type JikanFullPayload, parseJikanFull } from "./jikan-schema";
import {
  type EnrichmentClient,
  type EnrichmentRecord,
  notFoundRecord,
} from "./types";

/** public instance rate limit, 3 rps burst and 60/min sustained */
export const JIKAN_BASE_URL = "https://api.jikan.moe/v4";

export interface JikanClientOptions {
  /** rate limited fetch composed by the registry */
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;

  /** base url override for tests and self-hosted instances */
  baseUrl?: string;
}

/**
 * builds the jikan lane
 *
 * the public instance is known to be flaky, so the scheduler treats this
 * lane as best-effort and shrinks when it dies
 *
 * @param options - rate limited fetch plus an optional base url
 * @returns the jikan EnrichmentClient
 */
export function createJikanClient(
  options: JikanClientOptions,
): EnrichmentClient {
  const { fetchImpl } = options;
  const base = options.baseUrl ?? JIKAN_BASE_URL;

  return {
    id: "jikan",

    async fetchFull(malId, type): Promise<EnrichmentRecord | null> {
      const response = await fetchImpl(`${base}/${type}/${malId}/full`);

      if (response.status === 404) {
        return notFoundRecord(malId, type, "jikan");
      }

      if (!response.ok) {
        throw new Error(
          `jikan returned ${response.status} for ${type}/${malId}`,
        );
      }

      const payload = (await response.json()) as { data: JikanFullPayload };

      return parseJikanFull(payload.data, malId, type, "jikan");
    },
  };
}
