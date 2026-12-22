import type { MediaType, PartitionSpec } from "@crawl/types";

/**
 * mal allocates ids roughly sequentially per type, a small margin covers a
 * year of growth, probing past the live max just returns 404s
 */
export const MAL_ID_ENDS: Record<MediaType, number> = {
  anime: 68_000,
  manga: 202_000,
};

/** 100 pages x 50 ids per page, the runner's max pages cap */
export const BAND_SIZE = 5_000;

/** each page probes this many ids concurrently inside fetchPage */
export const IDS_PER_PAGE = 50;

/**
 * builds the disjoint mal id-band partitions for one type
 *
 * bands replace anilist's format x year slices: mal has no list endpoint, so
 * the walk probes the id range directly and a band is the resumable unit
 *
 * @param type - the media type to partition
 * @returns band specs with stable checkpoint keys
 */
export function malPartitions(type: MediaType): PartitionSpec[] {
  const end = MAL_ID_ENDS[type];
  const bands: PartitionSpec[] = [];

  for (let first = 1; first <= end; first += BAND_SIZE) {
    const last = Math.min(first + BAND_SIZE - 1, end);

    bands.push({ key: `ids-${first}-${last}` });
  }

  return bands;
}

/**
 * resolves a band key back to its inclusive id range
 *
 * @param key - the band key from malPartitions
 * @returns the first and last id of the band
 * @throws {Error} when the key is not a mal band key
 */
export function bandBounds(key: string): { first: number; last: number } {
  const match = /^ids-(\d+)-(\d+)$/.exec(key);

  if (match === null) {
    throw new Error(`mal partition key is not an id band: ${key}`);
  }

  return { first: Number(match[1]), last: Number(match[2]) };
}
