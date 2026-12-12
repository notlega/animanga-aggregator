import { ensureOk } from "../../libs/http";
import type { MediaType, PageAdapter, PartitionSpec } from "../../types";
import { normaliseMedia } from "./normalise";
import { type AniListPartition, anilistPartitions } from "./partitions";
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
 * walks the catalog in disjoint partitions (format x isAdult x seasonYear for
 * known-overflow slices) so no query crosses the 5000-entry page depth cap.
 * surfaces graphql errors loudly, skips malformed rows
 *
 * @param options - media type plus the rate limited fetch from the registry
 * @returns the adapter for crawl()
 */
export function createAniListAdapter(
  options: AniListAdapterOptions,
): PageAdapter {
  const { fetchImpl, type } = options;
  const partitions: AniListPartition[] = anilistPartitions(type);

  return {
    provider: "anilist",

    partitions(): PartitionSpec[] {
      return partitions.map((partition) => ({ key: partition.key }));
    },

    async fetchPage(spec, page) {
      const partition = partitions.find((p) => p.key === spec.key);

      if (partition === undefined) {
        throw new Error(`unknown anilist partition: ${spec.key}`);
      }

      const response = await fetchImpl(ANILIST_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: buildQuery(type, partition.filters).query,
          variables: { page, perPage: 50 },
        }),
      });

      await ensureOk(response);

      const payload = (await response.json()) as AniListPageResponse;

      if (payload.errors !== undefined && payload.errors.length > 0) {
        throw new Error(
          `anilist graphql errors in ${spec.key}: ${payload.errors.map((e) => e.message).join("; ")}`,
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
