import type { Database, LibraryStatus } from "@db/types";
import { dequantizeVector, EMBED_DIMS } from "@recs/embeddings";
import { loadRows, type RecResult, removeFromPool } from "@recs/engine";
import {
  dropPool,
  filterPool,
  loadFeatureMaps,
  type PoolFilters,
  removeAdult,
  scorePool,
} from "@recs/features";
import {
  aggregateBreakdown,
  type FeatureBlocks,
  scoreBreakdown,
  type Weights,
} from "@recs/score";
import { type Kysely, sql } from "kysely";

/** taste weight per library status, dropped contributes nothing at all */
export const STATUS_WEIGHTS: Record<LibraryStatus, number> = {
  watching: 1,
  reading: 1,
  completed: 1,
  on_hold: 0.6,
  planning: 0.3,
  dropped: 0,
};

/** the taste profile of one library, per catalog type */
export interface TasteVector {
  /** catalog type this taste belongs to */
  type: string;

  /** weighted mean of member embeddings, l2 normalised */
  dense: Float32Array;

  /** sparse feature blocks, means over the member weights */
  blocks: FeatureBlocks;

  /** library rows that carried weight */
  members: number;

  /** total weight behind the vector */
  weight: number;
}

/**
 * status weight times score modulation, unrated rows keep the bare status
 * weight, a 10/10 doubles it and a 1/10 keeps 0.55 of it
 *
 * @param status - the library status
 * @param score - user score 0-10 or null
 * @returns the member weight
 */
export function memberWeight(
  status: LibraryStatus,
  score: number | null,
): number {
  const base = STATUS_WEIGHTS[status] ?? 0;

  if (base === 0 || score === null) {
    return base;
  }

  return base * (0.5 + score / 20);
}

/**
 * library fingerprint for the cache key, count plus newest update timestamp
 * any import, edit or unify remap moves one of the two
 *
 * @param db - open catalog database
 * @returns the fingerprint string
 */
export async function libraryFingerprint(
  db: Kysely<Database>,
): Promise<string> {
  const row = await db
    .selectFrom("library")
    .select((eb) => [
      eb.fn.countAll<number>().as("count"),
      eb.fn.max("updated_at").as("newest"),
    ])
    .executeTakeFirstOrThrow();

  return `${row.count}:${row.newest}`;
}

/**
 * builds the taste profile for one catalog type from the library
 * dropped rows never enter, members without an embedding only feed the
 * sparse blocks; the vector is null when no member carries an embedding
 * because a zero dense vector would prefilter on nothing
 *
 * @param db - open catalog database
 * @param type - anime or manga
 * @returns the taste vector or null when unusable
 */
export async function loadTasteVector(
  db: Kysely<Database>,
  type: string,
): Promise<TasteVector | null> {
  const rows = await db
    .selectFrom("library")
    .innerJoin("media", "media.internal_id", "library.internal_id")
    .select(["library.internal_id", "library.status", "library.score"])
    .where("media.type", "=", type)
    .execute();

  const members = rows
    .map((row) => ({
      internalId: row.internal_id,
      weight: memberWeight(row.status, row.score),
    }))
    .filter((row) => row.weight > 0);

  if (members.length === 0) {
    return null;
  }

  const memberIds = members.map((row) => row.internalId);
  const blocks = await mergeBlocks(db, members);
  const vectorRows = await db
    .selectFrom("media_embeddings")
    .select(["internal_id", "vector"])
    .where("internal_id", "in", memberIds)
    .execute();

  const weightById = new Map(
    members.map((row) => [row.internalId, row.weight]),
  );
  const dense = new Float32Array(EMBED_DIMS);
  let denseWeight = 0;

  for (const row of vectorRows) {
    const weight = weightById.get(row.internal_id);

    if (weight === undefined) {
      continue;
    }

    const values = new Float32Array(EMBED_DIMS);

    dequantizeVector(row.vector, values);

    for (let i = 0; i < EMBED_DIMS; i += 1) {
      dense[i] += weight * values[i];
    }

    denseWeight += weight;
  }

  if (denseWeight === 0) {
    return null;
  }

  let norm = 0;

  for (let i = 0; i < EMBED_DIMS; i += 1) {
    dense[i] /= denseWeight;
    norm += dense[i] * dense[i];
  }

  norm = Math.sqrt(norm);

  if (norm > 0) {
    for (let i = 0; i < EMBED_DIMS; i += 1) {
      dense[i] /= norm;
    }
  }

  let totalWeight = 0;

  for (const row of members) {
    totalWeight += row.weight;
  }

  return { type, dense, blocks, members: members.length, weight: totalWeight };
}

/**
 * merges member feature maps into one weighted block set
 * genres, studios and staff keep plain membership, tag ranks become the
 * weight mean over members carrying the tag
 *
 * @param db - open catalog database
 * @param members - internal id and weight pairs
 * @returns the merged blocks
 */
async function mergeBlocks(
  db: Kysely<Database>,
  members: { internalId: number; weight: number }[],
): Promise<FeatureBlocks> {
  const maps = await loadFeatureMaps(
    db,
    members.map((row) => row.internalId),
  );
  const weightById = new Map(
    members.map((row) => [row.internalId, row.weight]),
  );

  const genres = new Set<string>();
  const studios = new Set<string>();
  const staff = new Set<string>();
  const tagSum = new Map<string, number>();
  const tagWeight = new Map<string, number>();

  for (const [internalId, blocks] of maps) {
    const weight = weightById.get(internalId) ?? 0;

    if (weight === 0) {
      continue;
    }

    for (const genre of blocks.genres) {
      genres.add(genre);
    }

    for (const studio of blocks.studios) {
      studios.add(studio);
    }

    for (const person of blocks.staff) {
      staff.add(person);
    }

    for (const [tag, rank] of blocks.tags) {
      if (rank === null) {
        continue;
      }

      tagSum.set(tag, (tagSum.get(tag) ?? 0) + weight * rank);
      tagWeight.set(tag, (tagWeight.get(tag) ?? 0) + weight);
    }
  }

  const tags = new Map<string, number | null>();

  for (const [tag, sum] of tagSum) {
    const share = tagWeight.get(tag) ?? 1;

    tags.set(tag, sum / share);
  }

  return { genres, tags, studios, staff };
}

/** pool size before sparse scoring, the dense prefilter keeps this bounded */
const PREFILTER_K = 3000;

/** rows per pool insert batch */
const POOL_BATCH = 500;

/** pool temp table sequence for the forYou ranking */
let poolSeq = 0;

/** the forYou payload, rows plus the member count behind them */
export interface ForYouPayload {
  /** ranked recs, best first */
  rows: RecResult[];

  /** library rows that carried weight, 0 means no usable taste */
  members: number;
}

/** payload cache keyed by type, weights, options and library fingerprint */
const payloadCache = new Map<string, ForYouPayload>();

/**
 * serves the forYou payload for one type, cached until the library
 * fingerprint, the weights or the options change
 *
 * @param db - open catalog database
 * @param type - anime or manga
 * @param weights - weights from config
 * @param fingerprint - the library fingerprint from libraryFingerprint
 * @param options - optional pool filters and adult toggle
 * @returns the payload
 */
export async function forYou(
  db: Kysely<Database>,
  type: string,
  weights: Weights,
  fingerprint: string,
  options?: { filters?: PoolFilters; nsfw?: boolean },
): Promise<ForYouPayload> {
  const key = JSON.stringify([type, weights, fingerprint, options]);
  const cached = payloadCache.get(key);

  if (cached !== undefined) {
    return cached;
  }

  const taste = await loadTasteVector(db, type);

  if (taste === null) {
    // no dense vector: either the library has nothing weighted for this type
    // or no member carries an embedding, the count tells the two apart so the
    // ui can say the right thing
    const countRow = await db
      .selectFrom("library")
      .innerJoin("media", "media.internal_id", "library.internal_id")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .where("media.type", "=", type)
      .where("library.status", "!=", "dropped")
      .executeTakeFirstOrThrow();

    const payload: ForYouPayload = {
      rows: [],
      members: countRow.count,
    };

    payloadCache.set(key, payload);

    return payload;
  }

  const rows = await rankForYou(db, taste, {
    weights,
    limit: 50,
    filters: options?.filters,
    nsfw: options?.nsfw,
  });
  const payload: ForYouPayload = {
    rows,
    members: taste.members,
  };

  payloadCache.set(key, payload);

  return payload;
}

export interface ForYouOptions {
  /** weights from config */
  weights: Weights;

  /** include adult flagged candidates, false by default */
  nsfw?: boolean;

  /** facet filters applied to the pool before ranking */
  filters?: PoolFilters;

  /** max results */
  limit?: number;
}

/** cached type partition vectors, validated against the media row count */
interface VectorCache {
  count: number;
  ids: number[];
  blobs: Buffer[];
}

const vectorCache = new Map<string, VectorCache>();

/**
 * loads the type partition vectors, dequantised per call in a scratch array
 * so the cache stays at int8 size, ~80mb for the manga partition
 *
 * @param db - open catalog database
 * @param type - anime or manga
 * @returns the cached ids and blobs
 */
async function loadVectors(
  db: Kysely<Database>,
  type: string,
): Promise<VectorCache> {
  const countRow = await db
    .selectFrom("media")
    .select((eb) => eb.fn.countAll<number>().as("count"))
    .where("type", "=", type)
    .executeTakeFirstOrThrow();

  const cached = vectorCache.get(type);

  if (cached !== undefined && cached.count === countRow.count) {
    return cached;
  }

  const rows = await db
    .selectFrom("media_embeddings")
    .innerJoin("media", "media.internal_id", "media_embeddings.internal_id")
    .select(["media_embeddings.internal_id", "media_embeddings.vector"])
    .where("media.type", "=", type)
    .execute();

  const fresh: VectorCache = {
    count: countRow.count,
    ids: rows.map((row) => row.internal_id),
    blobs: rows.map((row) => row.vector),
  };

  vectorCache.set(type, fresh);

  return fresh;
}

/**
 * ranks recommendations against a taste profile
 * dense cosine prefilters the type partition to the closest PREFILTER_K
 * works, those stage the pool directly instead of the feature union scan,
 * then the sparse blocks score through the same sql aggregates as similar
 *
 * @param db - open catalog database
 * @param taste - the taste profile from loadTasteVector
 * @param options - weights plus filters
 * @returns ranked recs, best first
 */
export async function rankForYou(
  db: Kysely<Database>,
  taste: TasteVector,
  options: ForYouOptions,
): Promise<RecResult[]> {
  const cache = await loadVectors(db, taste.type);

  if (cache.ids.length === 0) {
    return [];
  }

  const scores = new Float32Array(cache.ids.length);
  const scratch = new Float32Array(EMBED_DIMS);

  for (let i = 0; i < cache.ids.length; i += 1) {
    dequantizeVector(cache.blobs[i], scratch);

    let dot = 0;

    for (let d = 0; d < EMBED_DIMS; d += 1) {
      dot += taste.dense[d] * scratch[d];
    }

    scores[i] = dot;
  }

  const order = cache.ids
    .map((_, index) => index)
    .sort((left, right) => scores[right] - scores[left])
    .slice(0, Math.min(PREFILTER_K, cache.ids.length));

  poolSeq += 1;
  const pool = `rec_pool_f${poolSeq.toString(36)}`;

  try {
    await sql`create temp table ${sql.raw(pool)} (id integer primary key)`.execute(
      db,
    );

    for (let offset = 0; offset < order.length; offset += POOL_BATCH) {
      const values = sql.join(
        order
          .slice(offset, offset + POOL_BATCH)
          .map((index) => sql`(${cache.ids[index]})`),
        sql`, `,
      );

      await sql`insert or ignore into ${sql.raw(pool)} (id) values ${values}`.execute(
        db,
      );
    }

    const libraryRows = await db
      .selectFrom("library")
      .innerJoin("media", "media.internal_id", "library.internal_id")
      .select("library.internal_id")
      .where("media.type", "=", taste.type)
      .execute();

    await removeFromPool(
      db,
      pool,
      libraryRows.map((row) => row.internal_id),
    );

    if (options.nsfw !== true) {
      await removeAdult(db, pool);
    }

    if (options.filters !== undefined) {
      await filterPool(db, pool, options.filters);
    }

    const aggregates = await scorePool(db, pool, taste.blocks);
    const cosineById = new Map<number, number>();

    for (const index of order) {
      cosineById.set(cache.ids[index], scores[index]);
    }

    const poolRows = await sql<{
      id: number;
    }>`select id from ${sql.raw(pool)}`.execute(db);

    const ranked = poolRows.rows
      .map((row) => {
        const dense = cosineById.get(row.id) ?? 0;
        const counts = aggregates.get(row.id) ?? {
          genres: { shared: 0, total: 0 },
          tags: { wsum: 0, shared: 0 },
          studios: { shared: 0, total: 0 },
          staff: { shared: 0, total: 0 },
        };
        const breakdown = aggregateBreakdown(
          taste.blocks,
          counts,
          options.weights,
        );

        return {
          internalId: row.id,
          dense,
          total: breakdown.total + options.weights.dense * dense,
        };
      })
      .sort((left, right) => right.total - left.total)
      .slice(0, options.limit ?? 50);

    const ids = ranked.map((row) => row.internalId);

    if (ids.length === 0) {
      return [];
    }

    const featureMaps = await loadFeatureMaps(db, ids);
    const rows = await loadRows(db, ids);
    const denseById = new Map(ranked.map((row) => [row.internalId, row.dense]));
    const results: RecResult[] = [];

    for (const row of rows) {
      const blocks = featureMaps.get(row.internal_id) ?? {
        genres: new Set<string>(),
        tags: new Map<string, number | null>(),
        studios: new Set<string>(),
        staff: new Set<string>(),
      };

      results.push({
        internalId: row.internal_id,
        provider: row.provider,
        externalId: row.external_id,
        title: row.title_english ?? row.title_romaji ?? row.title_native,
        coverUrl: row.cover_url,
        isAdult: row.is_adult === 1,
        score: row.score,
        popularity: row.popularity,
        type: row.type,
        dense: denseById.get(row.internal_id),
        breakdown: scoreBreakdown(taste.blocks, blocks, options.weights),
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
