import { type Kysely, sql } from "kysely";

import type { Database } from "../db/types";
import { cosine, dequantizeVector, EMBED_DIMS } from "./embeddings";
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

/** rows per embedding read batch, pk in-lists stay far below the bind cap */
const EMBED_BATCH = 500;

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

  /** cosine against the taste vector or source embedding, set by the forYou and similar rankings */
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

  /** min sparse weighted total, 0-1 scale, dense applies after the gate */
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
 * loads one work embedding, dequantised
 *
 * @param db - open catalog database
 * @param internalId - the work to read
 * @returns the float vector, null when the work carries no embedding
 */
async function loadEmbedding(
  db: Kysely<Database>,
  internalId: number,
): Promise<Float32Array | null> {
  const row = await db
    .selectFrom("media_embeddings")
    .select("vector")
    .where("internal_id", "=", internalId)
    .executeTakeFirst();

  if (row === undefined) {
    return null;
  }

  const vector = new Float32Array(EMBED_DIMS);

  dequantizeVector(row.vector, vector);

  return vector;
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
 * cosines every pool candidate against the source embedding
 *
 * ids read in batches so the in-list stays bounded, candidates without an
 * embedding simply stay absent from the map and score 0 downstream
 *
 * @param db - open catalog database
 * @param pool - the pool temp table name
 * @param sourceVector - the dequantised source embedding
 * @returns cosine per candidate id
 */
async function poolCosine(
  db: Kysely<Database>,
  pool: string,
  sourceVector: Float32Array,
): Promise<Map<number, number>> {
  const rows = await sql<{
    id: number;
  }>`select id from ${sql.raw(pool)}`.execute(db);
  const scores = new Map<number, number>();
  const scratch = new Float32Array(EMBED_DIMS);

  for (let offset = 0; offset < rows.rows.length; offset += EMBED_BATCH) {
    const ids = rows.rows
      .slice(offset, offset + EMBED_BATCH)
      .map((row) => row.id);
    const vectors = await db
      .selectFrom("media_embeddings")
      .select(["internal_id", "vector"])
      .where("internal_id", "in", ids)
      .execute();

    for (const row of vectors) {
      dequantizeVector(row.vector, scratch);
      scores.set(row.internal_id, cosine(sourceVector, scratch));
    }
  }

  return scores;
}

/**
 * runtime weighted recommendations for one work
 *
 * candidates = any media sharing a canonical tag, genre, studio or person,
 * staged into a per-call temp table by four insert-selects, ranked from sql
 * aggregate counts, then the top results hydrate full blocks for the exact
 * breakdown. a source embedding adds a dense cosine term to the total with
 * the same weights.dense knob as forYou, minScore still gates on the sparse
 * total so feature overlap decides candidacy. runtime query on purpose:
 * hidden gems need arbitrary weights, not precomputed lists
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
  const sourceVector = await loadEmbedding(db, internalId);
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
    const denseScores =
      sourceVector === null
        ? new Map<number, number>()
        : await poolCosine(db, pool, sourceVector);
    const ranked = [...aggregates.entries()]
      .map(([candidateId, candidateCounts]) => {
        const sparse = aggregateBreakdown(
          source.blocks,
          candidateCounts,
          options.weights,
        ).total;
        const dense = denseScores.get(candidateId) ?? 0;

        return {
          internalId: candidateId,
          sparse,
          dense,
          total: sparse + options.weights.dense * dense,
        };
      })
      .filter((entry) => entry.sparse >= minScore)
      .sort((left, right) => right.total - left.total)
      .slice(0, limit);

    const ids = ranked.map((entry) => entry.internalId);

    if (ids.length === 0) {
      return [];
    }

    const featureMaps = await loadFeatureMaps(db, ids);
    const rows = await loadRows(db, ids);
    const denseById = new Map(
      ranked.map((entry) => [entry.internalId, entry.dense]),
    );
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
        dense: denseById.get(row.internal_id),
        breakdown: scoreBreakdown(source.blocks, blocks, options.weights),
      });
    }

    results.sort(
      (left, right) =>
        right.breakdown.total +
        options.weights.dense * (right.dense ?? 0) -
        (left.breakdown.total + options.weights.dense * (left.dense ?? 0)),
    );

    return results;
  } finally {
    await dropPool(db, pool);
  }
}
