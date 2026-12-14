import type { Weights } from "@libs/config";

export type { Weights };

export interface FeatureBlocks {
  /** canonical genre ids */
  genres: Set<string>;

  /** canonical tag id to provider rank, null where absent */
  tags: Map<string, number | null>;

  /** studio names */
  studios: Set<string>;

  /** person and role pairs */
  staff: Set<string>;
}

export interface BlockScore {
  /** genre jaccard, 0-1 */
  genres: number;

  /** rank weighted tag overlap, 0-1 */
  tags: number;

  /** studio min-side overlap, 0-1 */
  studios: number;

  /** staff jaccard, 0-1 */
  staff: number;
}

export interface BlockCounts {
  /** shared over pool-wide distinct canonical ids */
  genres: { shared: number; total: number };

  /** summed rank products over shared tags */
  tags: { wsum: number; shared: number };

  /** shared studios over pool-wide studio count */
  studios: { shared: number; total: number };

  /** shared person and role pairs over pool-wide staff count */
  staff: { shared: number; total: number };
}

/** shared over union of the two sets, 0 when both empty */
export function jaccard(source: Set<string>, candidate: Set<string>): number {
  if (source.size === 0 && candidate.size === 0) {
    return 0;
  }

  let shared = 0;

  for (const item of source) {
    if (candidate.has(item)) {
      shared += 1;
    }
  }

  const union = source.size + candidate.size - shared;

  return union === 0 ? 0 : shared / union;
}

/**
 * rank weighted tag overlap in [0, 1]
 *
 * anilist tag rank 0-100 acts as confidence, null ranks count as 50. normalised
 * per shared tag so tag-rich entries do not dominate
 *
 * @param source - source feature tags with ranks
 * @param candidate - candidate feature tags with ranks
 * @returns overlap score
 */
export function tagOverlap(
  source: Map<string, number | null>,
  candidate: Map<string, number | null>,
): number {
  let score = 0;
  let shared = 0;

  for (const [name, sourceRank] of source) {
    const candidateRank = candidate.get(name);

    if (candidateRank === undefined) {
      continue;
    }

    score += ((sourceRank ?? 50) / 100) * ((candidateRank ?? 50) / 100);
    shared += 1;
  }

  return shared === 0 ? 0 : score / shared;
}

/** shared count over the smaller set, 0 when either side is empty */
export function setOverlap(
  source: Set<string>,
  candidate: Set<string>,
): number {
  if (source.size === 0 || candidate.size === 0) {
    return 0;
  }

  let shared = 0;

  for (const item of source) {
    if (candidate.has(item)) {
      shared += 1;
    }
  }

  return shared / Math.min(source.size, candidate.size);
}

/**
 * scores every block and weights the total
 *
 * staff uses jaccard so thin-staff matches cannot rocket to 1.0, studios keep
 * the min-side ratio because studio lists are tiny on both sides
 *
 * @param source - source feature blocks
 * @param candidate - candidate feature blocks
 * @param weights - weights from config
 * @returns per-block scores plus the weighted total
 */
export function scoreBreakdown(
  source: FeatureBlocks,
  candidate: FeatureBlocks,
  weights: Weights,
): BlockScore & { total: number } {
  const blocks: BlockScore = {
    genres: jaccard(source.genres, candidate.genres),
    tags: tagOverlap(source.tags, candidate.tags),
    studios: setOverlap(source.studios, candidate.studios),
    staff: jaccard(source.staff, candidate.staff),
  };

  return {
    ...blocks,
    total:
      weights.genres * blocks.genres +
      weights.tags * blocks.tags +
      weights.studios * blocks.studios +
      weights.staff * blocks.staff,
  };
}

/**
 * scores one candidate from pre-aggregated counts
 *
 * mirrors the set fns above from count form so scoring can run in sql for
 * every pool candidate and only the returned top results hydrate blocks
 *
 * @param source - source feature blocks
 * @param candidate - the candidate block counts
 * @param weights - weights from config
 * @returns per-block scores plus the weighted total
 */
export function aggregateBreakdown(
  source: FeatureBlocks,
  candidate: BlockCounts,
  weights: Weights,
): BlockScore & { total: number } {
  const genreUnion =
    source.genres.size + candidate.genres.total - candidate.genres.shared;
  const staffUnion =
    source.staff.size + candidate.staff.total - candidate.staff.shared;

  const blocks: BlockScore = {
    genres: genreUnion === 0 ? 0 : candidate.genres.shared / genreUnion,
    tags:
      candidate.tags.shared === 0
        ? 0
        : candidate.tags.wsum / candidate.tags.shared,
    studios:
      source.studios.size === 0 || candidate.studios.total === 0
        ? 0
        : candidate.studios.shared /
          Math.min(source.studios.size, candidate.studios.total),
    staff: staffUnion === 0 ? 0 : candidate.staff.shared / staffUnion,
  };

  return {
    ...blocks,
    total:
      weights.genres * blocks.genres +
      weights.tags * blocks.tags +
      weights.studios * blocks.studios +
      weights.staff * blocks.staff,
  };
}
