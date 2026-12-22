import { ensureOk } from "@crawl/libs/http";
import { JIKAN_BASE_URL } from "@crawl/providers/mal-enrich/jikan";
import { TENRAI_BASE_URL } from "@crawl/providers/mal-enrich/tenrai";
import type {
  FetchLike,
  MediaType,
  NormalisedEntry,
  PageAdapter,
  PartitionSpec,
} from "@crawl/types";

import {
  type MalEdgeFullPayload,
  type MalV4FullPayload,
  normaliseMalEntry,
} from "./normalise";
import { bandBounds, IDS_PER_PAGE, malPartitions } from "./partitions";

type MalLane = "edge" | "tenrai";

export interface MalAdapterOptions {
  /** which media type this adapter crawls */
  type: MediaType;

  /** rate limited fetch for the jikan-edge lane, composed by the registry */
  edgeFetch: FetchLike;

  /** rate limited fetch for the tenrai lane, composed by the registry */
  tenraiFetch: FetchLike;
}

/**
 * builds the mal PageAdapter
 *
 * walks the catalog as disjoint id bands because mal has no list endpoint.
 * every page probes its ids concurrently across both lanes, tenrai carries
 * two of three ids its 120/min window can afford and jikan-edge the rest,
 * keyed off the id so a resume reproduces the exact same split. 404s record
 * dead ids by absence; an edge 404 can also be an id the edge failed to
 * backfill, the weekly full walk re-probes every id so those gaps self-heal
 *
 * @param options - media type plus one rate limited fetch per lane
 * @returns the adapter for crawl()
 */
export function createMalAdapter(options: MalAdapterOptions): PageAdapter {
  const { type } = options;
  const partitions = malPartitions(type);

  const lanes: Record<MalLane, { base: string; fetch: FetchLike }> = {
    edge: { base: JIKAN_BASE_URL, fetch: options.edgeFetch },
    tenrai: { base: TENRAI_BASE_URL, fetch: options.tenraiFetch },
  };

  const probe = async (id: number): Promise<NormalisedEntry | null> => {
    const lane: MalLane = id % 3 === 0 ? "edge" : "tenrai";

    const response = await lanes[lane].fetch(
      `${lanes[lane].base}/${type}/${id}/full`,
    );

    if (response.status === 404) {
      return null;
    }

    await ensureOk(response);

    const envelope = (await response.json()) as { data: unknown };

    const entry =
      lane === "edge"
        ? normaliseMalEntry(envelope.data as MalEdgeFullPayload, type)
        : normaliseMalEntry(envelope.data as MalV4FullPayload, type);

    return entry;
  };

  return {
    provider: "mal",

    partitions(): PartitionSpec[] {
      return partitions;
    },

    async fetchPage(spec, page) {
      const band = bandBounds(spec.key);
      const first = band.first + (page - 1) * IDS_PER_PAGE;
      const last = Math.min(first + IDS_PER_PAGE - 1, band.last);
      const probes: Promise<NormalisedEntry | null>[] = [];

      for (let id = first; id <= last; id += 1) {
        probes.push(probe(id));
      }

      const settled = await Promise.all(probes);

      return {
        entries: settled.filter((entry) => entry !== null),
        hasNextPage: last < band.last,
      };
    },
  };
}
