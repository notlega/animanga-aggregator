import type { MediaType, ProviderId } from "@libs/consts";

export type { MediaType, ProviderId };

/** fetch compatible fn, production passes globalThis.fetch and tests a mock */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PageResult {
  entries: NormalisedEntry[];
  hasNextPage: boolean;
}

/**
 * one queryable slice of a provider catalog, disjoint from all others
 *
 * providers may need to slice by format, adult flag or season year to stay
 * under per-query depth caps (anilist caps page x perPage at 5000). the key is
 * stable across runs and doubles as the checkpoint key
 */
export interface PartitionSpec {
  /** stable partition id, checkpoint key */
  key: string;
}

/** resumable walk position of one partition */
export interface PartitionState {
  key: string;

  /** next page to fetch within the partition */
  nextPage: number;

  /** partition fully walked */
  done: boolean;
}

export interface CrawlPair {
  provider: ProviderId;
  type: MediaType;
}

/**
 * provider agnostic normalised entry
 *
 * the only media shape the rest of the pipeline (build-db, ui) ever sees. each
 * provider normalise maps its raw schema into this
 */
export interface NormalisedEntry {
  /** owning provider namespace */
  provider: ProviderId;

  /** id in the owning provider namespace, always TEXT, never null */
  externalId: string;

  /** cross-provider ids this entry claims, e.g. an anilist row claiming its mal twin */
  refs: {
    anilist?: string;
    mal?: string;
    anidb?: string;
    mangabaka?: string;
    comick?: string;
  };
  type: MediaType;
  titles: { romaji: string; english: string | null; native: string | null };

  /** iso country code of origin, JP manga, KR manhwa, CN/TW manhua */
  country: string | null;

  /** provider's own adult verdict, undefined when the provider carries none and ingest falls back to taxonomy */
  isAdult?: boolean;

  /** remote cover image url, hotlinked at render time, never downloaded */
  coverUrl: string | null;
  genres: string[];
  tags: { name: string; rank: number | null }[];
  studios: string[];
  staff: { name: string; role: string }[];

  /** provider aggregate mapped linearly to 0-100, display only, never merged downstream */
  score: number | null;

  /** native score values, build-db re-normalises from here never from score */
  scoreRaw: {
    value: number | null;
    scale: number;
    votes: number | null;

    /** provider rank by score, null where unpublished */
    rank?: number | null;

    kind: "weighted" | "mean" | "bayesian" | "aggregate";
  } | null;
  popularity: number | null;

  /** provider popularity rank where published, raw input; build-db copies it into mal stats */
  popularityRank: number | null;
  format: string | null;
  status: string | null;
  seasonYear: number | null;
  startYear: number | null;
  synopsis: string | null;
}

/**
 * page walk adapter, one per provider
 *
 * partitions() must return a deterministic, disjoint list covering the whole
 * catalog. fetchPage must trust hasNextPage only: total and lastPage are
 * degraded on anilist and absent elsewhere
 */
export interface PageAdapter {
  provider: ProviderId;
  partitions(type: MediaType): PartitionSpec[];
  fetchPage(
    spec: PartitionSpec,
    page: number,
    type: MediaType,
  ): Promise<PageResult>;
}
