import { type Kysely, sql } from "kysely";

import type { Database } from "../db/types";
import type { PoolFilters } from "./features";
import {
  dropPool,
  filterPool,
  loadFeatureMaps,
  removeAdult,
  scorePool,
  stagePool,
} from "./features";
import type { FeatureBlocks, Weights } from "./score";
import { aggregateBreakdown, scoreBreakdown } from "./score";

export interface RecResult {
  /** candidate row id */
  internalId: number;
  provider: string;
  externalId: string;
  title: string | null;

  /** remote cover image url, null means no cover */
  coverUrl: string | null;

  /** derived adult flag from ingest */
  isAdult: boolean;

  /** 0-100 provider score or null */
  score: number | null;

  /** absolute popularity count or null */
  popularity: number | null;

  /** catalog type, set by the forYou ranking only */
  type?: string;

  /** cosine against a taste vector, set by the forYou ranking only */
  dense?: number;

  breakdown: {
    genres: number;
    tags: number;
    studios: number;
    staff: number;
    total: number;
  };
}

export interface RecOptions {
  /** weights from config */
  weights: Weights;

  /** hide entries sharing an id namespace entry with the source work */
  excludeFranchise?: boolean;

  /** include adult-flagged candidates, false by default */
  nsfw?: boolean;

  /** facet filters applied to the pool before ranking */
  filters?: PoolFilters;

  /** min weighted total, 0-1 scale */
  minScore?: number;

  /** max results */
  limit?: number;
}

export interface CandidateRow {
  internal_id: number;
  provider: string;
  external_id: string;
  title_romaji: string | null;
  title_english: string | null;
  title_native: string | null;
  is_adult: number;
  cover_url: string | null;
  score: number | null;
  popularity: number | null;
  type: string;
}

interface SourceWork {
  type: string;
  blocks: FeatureBlocks;
}

/**
 * loads the source work and its feature blocks
 *
 * @param db - open catalog database
 * @param internalId - the source work
 * @returns the source type and feature blocks
 */
async function loadSource(
  db: Kysely<Database>,
  internalId: number,
): Promise<SourceWork> {
  const row = await db
    .selectFrom("media")
    .select(["type", "title_romaji", "title_native"])
    .where("internal_id", "=", internalId)
    .executeTakeFirstOrThrow();

  const maps = await loadFeatureMaps(db, [internalId]);
  const blocks = maps.get(internalId) ?? {
    genres: new Set<string>(),
    tags: new Map<string, number | null>(),
    studios: new Set<string>(),
    staff: new Set<string>(),
  };

  return { type: row.type, blocks };
}

/**
 * collects every row sharing an id namespace entry with the source work
 *
 * @param db - open catalog database
 * @param internalId - the source work
 * @returns franchise member row ids
 */
async function franchiseIds(
  db: Kysely<Database>,
  internalId: number,
): Promise<number[]> {
  const rows = await db
    .selectFrom("media_ids as a")
    .innerJoin("media_ids as b", (join) =>
      join
        .onRef("b.external_id", "=", "a.external_id")
        .onRef("b.provider", "=", "a.provider"),
    )
    .select("b.internal_id")
    .where("a.internal_id", "=", internalId)
    .execute();

  return rows.map((row) => row.internal_id);
}

/**
 * removes ids from the pool temp table
 *
 * franchise and self removals are small lists, no chunking needed
 *
 * @param db - open catalog database
 * @param pool - the pool temp table name
 * @param ids - internal ids to drop
 */
export async function removeFromPool(
  db: Kysely<Database>,
  pool: string,
  ids: number[],
): Promise<void> {
  if (ids.length === 0) {
    return;
  }

  const list = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

  await sql`delete from ${sql.raw(pool)} where id in (${list})`.execute(db);
}

/**
 * hydrates the candidate media rows for the ranked top ids
 *
 * @param db - open catalog database
 * @param ids - ranked internal ids
 * @returns the media rows
 */
export async function loadRows(
  db: Kysely<Database>,
  ids: number[],
): Promise<CandidateRow[]> {
  if (ids.length === 0) {
    return [];
  }

  return db
    .selectFrom("media")
    .select([
      "internal_id",
      "provider",
      "external_id",
      "title_romaji",
      "title_english",
      "title_native",
      "is_adult",
      "cover_url",
      "score",
      "popularity",
      "type",
    ])
    .where("internal_id", "in", ids)
    .execute();
}

/**
 * runtime weighted recommendations for one work
 *
 * candidates = any media sharing a canonical tag, genre, studio or person,
 * staged into a per-call temp table by four insert-selects, ranked from sql
 * aggregate counts, then the top results hydrate full blocks for the exact
 * breakdown. runtime query on purpose: hidden gems need arbitrary weights,
 * not precomputed lists
 *
 * @param db - open catalog database
 * @param internalId - the source work
 * @param options - weights from config plus filters
 * @returns ranked recs, best first
 */
export async function similar(
  db: Kysely<Database>,
  internalId: number,
  options: RecOptions,
): Promise<RecResult[]> {
  const limit = options.limit ?? 50;
  const minScore = options.minScore ?? 0;

  const source = await loadSource(db, internalId);
  const pool = await stagePool(db, source.type, source.blocks);

  try {
    if (options.excludeFranchise === true) {
      await removeFromPool(db, pool, await franchiseIds(db, internalId));
    }

    await removeFromPool(db, pool, [internalId]);

    if (options.nsfw !== true) {
      await removeAdult(db, pool);
    }

    if (options.filters !== undefined) {
      await filterPool(db, pool, options.filters);
    }

    const aggregates = await scorePool(db, pool, source.blocks);
    const ranked = [...aggregates.entries()]
      .map(([candidateId, candidateCounts]) => ({
        internalId: candidateId,
        total: aggregateBreakdown(
          source.blocks,
          candidateCounts,
          options.weights,
        ).total,
      }))
      .filter((entry) => entry.total >= minScore)
      .sort((a, b) => b.total - a.total)
      .slice(0, limit);

    const ids = ranked.map((entry) => entry.internalId);

    if (ids.length === 0) {
      return [];
    }

    const featureMaps = await loadFeatureMaps(db, ids);
    const rows = await loadRows(db, ids);
    const results: RecResult[] = [];

    for (const row of rows) {
      const blocks = featureMaps.get(row.internal_id);

      if (blocks === undefined) {
        continue;
      }

      results.push({
        internalId: row.internal_id,
        provider: row.provider,
        externalId: row.external_id,
        title: row.title_english ?? row.title_romaji ?? row.title_native,
        coverUrl: row.cover_url,
        isAdult: row.is_adult === 1,
        score: row.score,
        popularity: row.popularity,
        breakdown: scoreBreakdown(source.blocks, blocks, options.weights),
      });
    }

    results.sort((a, b) => b.breakdown.total - a.breakdown.total);

    return results;
  } finally {
    await dropPool(db, pool);
  }
}
