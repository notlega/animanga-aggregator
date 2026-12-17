import type { Database, LibraryStatus } from "@db/types";
import { dequantizeVector, EMBED_DIMS } from "@recs/embeddings";
import { loadFeatureMaps } from "@recs/features";
import type { FeatureBlocks } from "@recs/score";
import type { Kysely } from "kysely";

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
