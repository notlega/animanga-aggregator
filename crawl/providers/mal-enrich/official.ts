import {
  type EnrichmentClient,
  type EnrichmentRecord,
  notFoundRecord,
} from "./types";

/** official mal v2, one request per entry at a documented ~1/s */
export const MAL_BASE_URL = "https://api.myanimelist.net/v2";

/** fields pulled off the mal v2 entry response */
const MAL_FIELDS = [
  "mean",
  "num_scoring_users",
  "rank",
  "popularity",
  "num_list_users",
  "title_japanese",
].join(",");

export interface OfficialClientOptions {
  /** rate limited fetch composed by the registry */
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;

  /** mal client id from config, required by the api */
  clientId: string;

  /** base url override for tests */
  baseUrl?: string;
}

/**
 * builds the official mal lane
 *
 * payload shape differs from jikan-v4, so this adapter maps its own fields;
 * live shape unverified until a client id exists, verify on first real run
 *
 * @param options - rate limited fetch, client id, optional base url
 * @returns the official EnrichmentClient
 */
export function createOfficialClient(
  options: OfficialClientOptions,
): EnrichmentClient {
  const { fetchImpl, clientId } = options;
  const base = options.baseUrl ?? MAL_BASE_URL;

  return {
    id: "official",

    async fetchFull(malId, type): Promise<EnrichmentRecord | null> {
      const response = await fetchImpl(
        `${base}/${type}/${malId}?fields=${MAL_FIELDS}`,
        {
          headers: { "X-MAL-CLIENT-ID": clientId },
        },
      );

      if (response.status === 404) {
        return notFoundRecord(malId, type, "official");
      }

      if (!response.ok) {
        throw new Error(`mal returned ${response.status} for ${type}/${malId}`);
      }

      const data = (await response.json()) as {
        mean?: number | null;
        num_scoring_users?: number | null;
        rank?: number | null;
        popularity?: number | null;
        num_list_users?: number | null;
        title_japanese?: string | null;
      };

      return {
        malId,
        type,
        score: data.mean ?? null,
        scoredBy: data.num_scoring_users ?? null,
        rank: data.rank ?? null,
        popularity: data.popularity ?? null,
        members: data.num_list_users ?? null,
        titleJapanese: data.title_japanese ?? null,
        source: "official",
        error: null,
      };
    },
  };
}
