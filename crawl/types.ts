import type { MediaType, ProviderId } from "../src/consts";

export type { MediaType, ProviderId };

/** fetch compatible fn, production passes globalThis.fetch and tests a mock */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PageResult {
  entries: NormalisedEntry[];
  hasNextPage: boolean;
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
    kind: "weighted" | "mean" | "bayesian" | "aggregate";
  } | null;
  popularity: number | null;

  /** provider rank where no count exists (mangabaka only), raw input never read downstream */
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
 * fetchPage must trust hasNextPage only: total and lastPage are degraded on
 * anilist and absent elsewhere
 */
export interface PageAdapter {
  provider: ProviderId;
  fetchPage(page: number, type: MediaType): Promise<PageResult>;
}
