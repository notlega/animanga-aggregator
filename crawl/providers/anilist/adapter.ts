import { ensureOk } from "../../libs/http";
import type { MediaType, PageAdapter } from "../../types";import { normaliseMedia } from "./normalise";
import { ANILIST_ENDPOINT, buildQuery } from "./query";
import type { AniListPageResponse } from "./types";

export interface AniListAdapterOptions {
  /** which media type this adapter crawls */
  type: MediaType;

  /** rate limited fetch, composed by the registry, shared across pages */
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
}

/**
 * builds the anilist PageAdapter
 *
 * walks pages on hasNextPage (total and lastPage are degraded upstream),
 * normalises every media block, surfaces graphql errors loudly. malformed rows
 * (null media, missing id) are skipped, not fatal
 *
 * @param options - media type plus the rate limited fetch from the registry
 * @returns the adapter for crawl()
 */
export function createAniListAdapter(
  options: AniListAdapterOptions,
): PageAdapter {
  const { fetchImpl, type } = options;
  const { query } = buildQuery(type);

  return {
    provider: "anilist",
    async fetchPage(page) {
      const response = await fetchImpl(ANILIST_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables: { page, perPage: 50 } }),
      });

      await ensureOk(response);

      const payload = (await response.json()) as AniListPageResponse;

      if (payload.errors !== undefined && payload.errors.length > 0) {
        throw new Error(
          `anilist graphql errors: ${payload.errors.map((e) => e.message).join("; ")}`,
        );
      }

      const pageData = payload.data?.Page;
      const media = pageData?.media ?? [];
      const hasNextPage = pageData?.pageInfo?.hasNextPage ?? false;
      const entries = [];

      for (const item of media) {
        if (item === null || item.id === undefined) {
          continue;
        }

        entries.push(normaliseMedia(item, type));
      }

      return { entries, hasNextPage };
    },
  };
}
