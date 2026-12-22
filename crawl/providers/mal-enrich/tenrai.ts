import { type JikanV4FullPayload, parseJikanV4Full } from "./tenrai-schema";
import {
  type EnrichmentClient,
  type EnrichmentRecord,
  notFoundRecord,
} from "./types";

/** tenrai burst is 4/s but the minute window binds at 120, so 2/s sustained */
export const TENRAI_BASE_URL = "https://api.tenrai.org/v1";

export interface TenraiClientOptions {
  /** rate limited fetch composed by the registry */
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;

  /** base url override for tests */
  baseUrl?: string;
}

/**
 * builds the tenrai lane
 *
 * tenrai speaks the jikan-v4 schema and never touches mal servers
 *
 * @param options - rate limited fetch plus an optional base url
 * @returns the tenrai EnrichmentClient
 */
export function createTenraiClient(
  options: TenraiClientOptions,
): EnrichmentClient {
  const { fetchImpl } = options;
  const base = options.baseUrl ?? TENRAI_BASE_URL;

  return {
    id: "tenrai",

    async fetchFull(malId, type): Promise<EnrichmentRecord | null> {
      const response = await fetchImpl(`${base}/${type}/${malId}/full`);

      if (response.status === 404) {
        return notFoundRecord(malId, type, "tenrai");
      }

      if (!response.ok) {
        throw new Error(
          `tenrai returned ${response.status} for ${type}/${malId}`,
        );
      }

      const payload = (await response.json()) as { data: JikanV4FullPayload };

      return parseJikanV4Full(payload.data, malId, type, "tenrai");
    },
  };
}
