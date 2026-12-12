import type { Weights } from "../src/config";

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

/** |A inter B| / |A union B|, 0 when both empty */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) {
    return 0;
  }

  let shared = 0;

  for (const item of a) {
    if (b.has(item)) {
      shared += 1;
    }
  }

  const union = a.size + b.size - shared;

  return union === 0 ? 0 : shared / union;
}

/**
 * rank weighted tag overlap in [0, 1]
 *
 * anilist tag rank 0-100 acts as confidence, null ranks count as 50. normalised
 * per shared tag so tag-rich entries do not dominate
 *
 * @param a - source feature tags with ranks
 * @param b - candidate feature tags with ranks
 * @returns overlap score
 */
export function tagOverlap(
  a: Map<string, number | null>,
  b: Map<string, number | null>,
): number {
  let score = 0;
  let shared = 0;

  for (const [name, rankA] of a) {
    const rankB = b.get(name);

    if (rankB === undefined) {
      continue;
    }

    const ra = (rankA ?? 50) / 100;
    const rb = (rankB ?? 50) / 100;

    score += ra * rb;
    shared += 1;
  }

  return shared === 0 ? 0 : score / shared;
}

/** shared count over the smaller set, 0 when either side is empty */
export function setOverlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let shared = 0;

  for (const item of a) {
    if (b.has(item)) {
      shared += 1;
    }
  }

  return shared / Math.min(a.size, b.size);
}

/**
 * scores every block and weights the total
 *
 * staff uses jaccard so thin-staff matches cannot rocket to 1.0, studios keep
 * the min-side ratio because studio lists are tiny on both sides
 *
 * @param a - source feature blocks
 * @param b - candidate feature blocks
 * @param w - weights from config
 * @returns per-block scores plus the weighted total
 */
export function scoreBreakdown(
  a: FeatureBlocks,
  b: FeatureBlocks,
  w: Weights,
): BlockScore & { total: number } {
  const blocks: BlockScore = {
    genres: jaccard(a.genres, b.genres),
    tags: tagOverlap(a.tags, b.tags),
    studios: setOverlap(a.studios, b.studios),
    staff: jaccard(a.staff, b.staff),
  };

  return {
    ...blocks,
    total:
      w.genres * blocks.genres +
      w.tags * blocks.tags +
      w.studios * blocks.studios +
      w.staff * blocks.staff,
  };
}
