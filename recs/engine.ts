import type { Kysely } from "kysely";

import type { Database } from "../db/types";
import { CHUNK, loadFeatureMaps } from "./features";
import type { FeatureBlocks, Weights } from "./score";
import { scoreBreakdown } from "./score";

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

  /** min weighted total, 0-1 scale */
  minScore?: number;

  /** max results */
  limit?: number;
}

interface CandidateRow {
  internal_id: number;
  provider: string;
  external_id: string;
  title_romaji: string | null;
  title_english: string | null;
  title_native: string | null;
  is_adult: number;
  cover_url: string | null;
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
    .select([
      "type",
      "provider",
      "external_id",
      "title_english",
      "title_romaji",
      "title_native",
    ])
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
 * unions the candidate id sets from the four feature blocks
 *
 * every query joins media to pin the candidate type to the source type
 *
 * @param db - open catalog database
 * @param source - the source feature blocks
 * @returns candidate internal ids
 */
async function collectCandidates(
  db: Kysely<Database>,
  source: SourceWork,
): Promise<Set<number>> {
  const ids = new Set<number>();

  if (source.blocks.tags.size > 0) {
    const rows = await db
      .selectFrom("media_tags")
      .innerJoin("media", "media.internal_id", "media_tags.internal_id")
      .select("media_tags.internal_id")
      .where("media.type", "=", source.type)
      .where("media_tags.canonical_id", "in", [...source.blocks.tags.keys()])
      .execute();

    for (const row of rows) {
      ids.add(row.internal_id);
    }
  }

  if (source.blocks.genres.size > 0) {
    const rows = await db
      .selectFrom("media_genres")
      .innerJoin("media", "media.internal_id", "media_genres.internal_id")
      .select("media_genres.internal_id")
      .where("media.type", "=", source.type)
      .where("media_genres.canonical_id", "in", [...source.blocks.genres])
      .execute();

    for (const row of rows) {
      ids.add(row.internal_id);
    }
  }

  if (source.blocks.studios.size > 0) {
    const rows = await db
      .selectFrom("media_people")
      .innerJoin("media", "media.internal_id", "media_people.internal_id")
      .select("media_people.internal_id")
      .where("media.type", "=", source.type)
      .where("media_people.person", "in", [...source.blocks.studios])
      .where("media_people.role", "=", "studio")
      .execute();

    for (const row of rows) {
      ids.add(row.internal_id);
    }
  }

  if (source.blocks.staff.size > 0) {
    const staffPersons = [...source.blocks.staff].map(
      (pair) => pair.split(":")[0],
    );
    const rows = await db
      .selectFrom("media_people")
      .innerJoin("media", "media.internal_id", "media_people.internal_id")
      .select("media_people.internal_id")
      .where("media.type", "=", source.type)
      .where("media_people.person", "in", staffPersons)
      .execute();

    for (const row of rows) {
      ids.add(row.internal_id);
    }
  }

  return ids;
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
 * hydrates the candidate media rows
 *
 * @param db - open catalog database
 * @param ids - candidate row ids
 * @returns the media rows
 */
async function loadRows(
  db: Kysely<Database>,
  ids: Set<number>,
): Promise<CandidateRow[]> {
  if (ids.size === 0) {
    return [];
  }

  // sqlite has a bound-variable cap, huge candidate sets must chunk
  const rows: CandidateRow[] = [];

  for (let i = 0; i < ids.size; i += CHUNK) {
    const chunk = [...ids].slice(i, i + CHUNK);
    const batch = await db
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
      ])
      .where("internal_id", "in", chunk)
      .execute();

    rows.push(...batch);
  }

  return rows;
}

/**
 * runtime weighted recommendations for one work
 *
 * candidates = any media sharing a canonical tag, genre, studio or person,
 * unioned in js from four indexed queries, scored in js. runtime query on
 * purpose: hidden gems need arbitrary weights, not precomputed lists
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
  const candidateIds = await collectCandidates(db, source);

  if (options.excludeFranchise === true) {
    for (const id of await franchiseIds(db, internalId)) {
      candidateIds.delete(id);
    }
  }

  candidateIds.delete(internalId);

  const featureMaps = await loadFeatureMaps(db, [...candidateIds]);
  const rows = await loadRows(db, candidateIds);
  const results: RecResult[] = [];

  for (const row of rows) {
    if (options.nsfw !== true && row.is_adult === 1) {
      continue;
    }

    const blocks = featureMaps.get(row.internal_id);

    if (blocks === undefined) {
      continue;
    }

    const breakdown = scoreBreakdown(source.blocks, blocks, options.weights);

    if (breakdown.total < minScore) {
      continue;
    }

    results.push({
      internalId: row.internal_id,
      provider: row.provider,
      externalId: row.external_id,
      title: row.title_english ?? row.title_romaji ?? row.title_native,
      coverUrl: row.cover_url,
      isAdult: row.is_adult === 1,
      breakdown,
    });
  }

  results.sort((a, b) => b.breakdown.total - a.breakdown.total);

  return results.slice(0, limit);
}
