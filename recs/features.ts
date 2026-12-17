import { type Kysely, type RawBuilder, sql } from "kysely";

import type { Database } from "../db/types";
import type { BlockCounts, FeatureBlocks } from "./score";

let poolSeq = 0;

/**
 * stages the candidate pool into a per-call temp table
 *
 * bulk feature reads join this table instead of chunking bound variables, so
 * a 300k candidate pool costs a handful of statements instead of thousands;
 * one connection serves every request but kysely queries interleave across
 * calls, so each call gets its own table name and drops it when done
 *
 * @param db - open catalog database
 * @param type - the source work type
 * @param blocks - the source feature blocks
 * @returns the temp table name
 */
export async function stagePool(
  db: Kysely<Database>,
  type: string,
  blocks: FeatureBlocks,
): Promise<string> {
  poolSeq += 1;
  const name = `rec_pool_${poolSeq.toString(36)}`;

  await sql`create temp table ${sql.raw(name)} (id integer primary key)`.execute(
    db,
  );

  await fillPool(
    db,
    name,
    "media_tags",
    "canonical_id",
    [...blocks.tags.keys()],
    type,
  );

  await fillPool(
    db,
    name,
    "media_genres",
    "canonical_id",
    [...blocks.genres],
    type,
  );

  const staffPersons = [...blocks.staff].map((pair) => pair.split(":")[0]);

  await fillPool(db, name, "media_people", "person", staffPersons, type);

  await fillPool(
    db,
    name,
    "media_people",
    "person",
    [...blocks.studios],
    type,
    "studio",
  );

  return name;
}

/**
 * drops the per-call pool temp table
 *
 * @param db - open catalog database
 * @param pool - the pool temp table name
 */
export async function dropPool(
  db: Kysely<Database>,
  pool: string,
): Promise<void> {
  await sql`drop table if exists ${sql.raw(pool)}`.execute(db);
}

/**
 * loads feature blocks for the given works in one pass per table
 *
 * canonical taxonomy ids are the vocabulary, provider raw names never mix
 * studios live in media_people with role = "studio". every staff role counts:
 * jaccard in the scoring fns keeps author-heavy matches bounded
 *
 * @param db - open catalog database
 * @param ids - internal ids to load
 * @returns feature blocks keyed by internal id
 */
export async function loadFeatureMaps(
  db: Kysely<Database>,
  ids: number[],
): Promise<Map<number, FeatureBlocks>> {
  const maps = new Map<number, FeatureBlocks>();

  if (ids.length === 0) {
    return maps;
  }

  const inList = sql`(${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )})`;

  const genres = await sql<{
    internal_id: number;
    canonical_id: string;
  }>`select internal_id, canonical_id from media_genres where internal_id in ${inList}`.execute(
    db,
  );

  for (const row of genres.rows) {
    block(maps, row.internal_id).genres.add(row.canonical_id);
  }

  const tags = await sql<{
    internal_id: number;
    canonical_id: string | null;
    rank: number | null;
  }>`select internal_id, canonical_id, rank from media_tags where internal_id in ${inList}`.execute(
    db,
  );

  for (const row of tags.rows) {
    if (row.canonical_id !== null) {
      block(maps, row.internal_id).tags.set(row.canonical_id, row.rank);
    }
  }

  const people = await sql<{
    internal_id: number;
    person: string;
    role: string;
  }>`select internal_id, person, role from media_people where internal_id in ${inList}`.execute(
    db,
  );

  for (const row of people.rows) {
    const blocks = block(maps, row.internal_id);

    if (row.role === "studio") {
      blocks.studios.add(row.person);
    } else {
      blocks.staff.add(`${row.person}:${row.role}`);
    }
  }

  return maps;
}

/**
 * returns the feature blocks for an id, creating empty blocks on first touch
 *
 * @param maps - the feature map being built
 * @param internalId - the candidate row id
 * @returns the blocks for the id
 */
function block(
  maps: Map<number, FeatureBlocks>,
  internalId: number,
): FeatureBlocks {
  const existing = maps.get(internalId);

  if (existing !== undefined) {
    return existing;
  }

  const fresh = {
    genres: new Set<string>(),
    tags: new Map<string, number | null>(),
    studios: new Set<string>(),
    staff: new Set<string>(),
  };

  maps.set(internalId, fresh);

  return fresh;
}

/**
 * inserts the ids of works sharing one of the source features into the pool
 *
 * source feature values are bounded (~50 max), so the in-list never nears the
 * bound-variable cap; `insert or ignore` dedupes across arms
 *
 * @param db - open catalog database
 * @param pool - the pool temp table name
 * @param table - the feature table to scan
 * @param column - the feature column holding the source values
 * @param values - the source feature values
 * @param type - the source work type
 * @param role - optional exact role filter
 */
async function fillPool(
  db: Kysely<Database>,
  pool: string,
  table: string,
  column: string,
  values: string[],
  type: string,
  role?: string,
): Promise<void> {
  if (values.length === 0) {
    return;
  }

  const list = sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
  const roleFilter =
    role === undefined ? sql`` : sql` and ${sql.raw(table)}.role = ${role}`;

  await sql`insert or ignore into ${sql.raw(pool)} (id)
    select distinct ${sql.raw(table)}.internal_id
    from ${sql.raw(table)}
    inner join media on media.internal_id = ${sql.raw(table)}.internal_id
    where media.type = ${type}
      and ${sql.raw(table)}.${sql.raw(column)} in (${list})${roleFilter}`.execute(
    db,
  );
}

/**
 * removes adult-flagged works from the pool before scoring
 *
 * @param db - open catalog database
 * @param pool - the pool temp table name
 */
export async function removeAdult(
  db: Kysely<Database>,
  pool: string,
): Promise<void> {
  await sql`delete from ${sql.raw(pool)} where id in (select internal_id from media where is_adult = 1)`.execute(
    db,
  );
}

/** facet filters the pool must satisfy before scoring */
export interface PoolFilters {
  /** media format, exact provider casing */
  format?: string;

  /** release status, exact provider casing */
  status?: string;

  /** anilist country code */
  country?: string;

  /** canonical genre ids the candidates must carry */
  genres?: string[];

  /** how the include list matches: any id suffices or every id required */
  genreMode?: "any" | "all";

  /** canonical genre ids that disqualify a candidate */
  genresNot?: string[];

  /** earliest release year, inclusive */
  yearFrom?: number;

  /** latest release year, inclusive */
  yearTo?: number;

  /** minimum aggregate score, 0-100 */
  minScore?: number;
}

/**
 * drops pool candidates the facet filters exclude
 *
 * media-column facets delete in one pass with or-joined fail predicates;
 * genre filters against media_genres because it lives in the feature table.
 * null values never match a filter, mirroring the catalog query semantics
 *
 * @param db - open catalog database
 * @param pool - the pool temp table name
 * @param filters - the facet values, all optional
 */
export async function filterPool(
  db: Kysely<Database>,
  pool: string,
  filters: PoolFilters,
): Promise<void> {
  const fail: RawBuilder<unknown>[] = [];
  const year = sql`coalesce(m.season_year, m.start_year)`;

  if (filters.format !== undefined) {
    fail.push(sql`m.format is null or m.format <> ${filters.format}`);
  }

  if (filters.status !== undefined) {
    fail.push(sql`m.status is null or m.status <> ${filters.status}`);
  }

  if (filters.country !== undefined) {
    fail.push(
      sql`m.country_of_origin is null or m.country_of_origin <> ${filters.country}`,
    );
  }

  if (filters.yearFrom !== undefined) {
    fail.push(sql`${year} is null or ${year} < ${filters.yearFrom}`);
  }

  if (filters.yearTo !== undefined) {
    fail.push(sql`${year} is null or ${year} > ${filters.yearTo}`);
  }

  if (filters.minScore !== undefined) {
    fail.push(sql`m.score is null or m.score < ${filters.minScore}`);
  }

  if (fail.length > 0) {
    const failAny = sql.join(fail, sql` or `);

    await sql`delete from ${sql.raw(pool)} where id in (
      select p.id from ${sql.raw(pool)} p
      join media m on m.internal_id = p.id
      where ${failAny}
    )`.execute(db);
  }

  if (filters.genres !== undefined && filters.genres.length > 0) {
    const list = sql.join(
      filters.genres.map((id) => sql`${id}`),
      sql`, `,
    );
    const having =
      filters.genreMode === "all"
        ? sql` having count(distinct canonical_id) = ${filters.genres.length}`
        : sql``;

    await sql`delete from ${sql.raw(pool)} where id in (
      select internal_id from media_genres
      where canonical_id in (${list})
      group by internal_id${having}
    )`.execute(db);
  }

  if (filters.genresNot !== undefined && filters.genresNot.length > 0) {
    const list = sql.join(
      filters.genresNot.map((id) => sql`${id}`),
      sql`, `,
    );

    await sql`delete from ${sql.raw(pool)} where id in (
      select internal_id from media_genres where canonical_id in (${list})
    )`.execute(db);
  }
}

/**
 * aggregates block counts for every pool candidate, one grouped query per
 * need
 *
 * shared counts ride the feature indexes from the source values inward, so
 * only works actually sharing a feature are touched; totals are fetched per
 * table only where the scoring formula consumes them (genres always, staff
 * and studios only for candidates with a shared row, tags never). tag ranks
 * dedupe per canonical id with max(coalesce(rank, 50)), replacing the js
 * last-write-wins collapse
 *
 * @param db - open catalog database
 * @param pool - the pool temp table name
 * @param blocks - the source feature blocks
 * @returns block counts keyed by internal id
 */
export async function scorePool(
  db: Kysely<Database>,
  pool: string,
  blocks: FeatureBlocks,
): Promise<Map<number, BlockCounts>> {
  const scores = new Map<number, BlockCounts>();

  if (blocks.tags.size > 0) {
    const source = [...blocks.tags.entries()].map(
      ([tag, rank]) => sql`(${tag}, ${rank})`,
    );

    const rows = await sql<{
      internal_id: number;
      wsum: number | null;
      shared: number;
    }>`with source(tag, rank) as (values ${sql.join(source, sql`, `)}),
      dedup as (
        select internal_id, canonical_id, max(coalesce(rank, 50)) as rank
        from media_tags
        where canonical_id in (select tag from source)
        group by internal_id, canonical_id
      )
      select dedup.internal_id as internal_id,
        sum((coalesce(source.rank, 50) / 100.0) * (dedup.rank / 100.0)) as wsum,
        count(*) as shared
      from dedup
      join source on source.tag = dedup.canonical_id
      join ${sql.raw(pool)} on ${sql.raw(pool)}.id = dedup.internal_id
      group by dedup.internal_id`.execute(db);

    for (const row of rows.rows) {
      candidateCounts(scores, row.internal_id).tags = {
        wsum: row.wsum ?? 0,
        shared: row.shared,
      };
    }
  }

  if (blocks.genres.size > 0) {
    const source = [...blocks.genres].map((genre) => sql`(${genre})`);

    const rows = await sql<{
      internal_id: number;
      shared: number;
    }>`with source(genre) as (values ${sql.join(source, sql`, `)})
      select m.internal_id as internal_id, count(*) as shared
      from media_genres m
      join source on source.genre = m.canonical_id
      join ${sql.raw(pool)} on ${sql.raw(pool)}.id = m.internal_id
      group by m.internal_id`.execute(db);

    for (const row of rows.rows) {
      candidateCounts(scores, row.internal_id).genres = {
        shared: row.shared,
        total: 0,
      };
    }

    const totals = await sql<{
      internal_id: number;
      total: number;
    }>`select m.internal_id as internal_id, count(*) as total
      from media_genres m
      join ${sql.raw(pool)} on ${sql.raw(pool)}.id = m.internal_id
      group by m.internal_id`.execute(db);

    for (const row of totals.rows) {
      const counts = candidateCounts(scores, row.internal_id);

      counts.genres = { shared: counts.genres.shared, total: row.total };
    }
  }

  if (blocks.studios.size > 0) {
    const source = [...blocks.studios].map((studio) => sql`(${studio})`);

    const rows = await sql<{
      internal_id: number;
      shared: number;
    }>`with source(name) as (values ${sql.join(source, sql`, `)})
      select m.internal_id as internal_id, count(*) as shared
      from media_people m
      join source on source.name = m.person
      join ${sql.raw(pool)} on ${sql.raw(pool)}.id = m.internal_id
      where m.role = 'studio'
      group by m.internal_id`.execute(db);

    for (const row of rows.rows) {
      candidateCounts(scores, row.internal_id).studios = {
        shared: row.shared,
        total: 0,
      };
    }

    const totals = await sql<{
      internal_id: number;
      total: number;
    }>`with source(name) as (values ${sql.join(source, sql`, `)}),
      shared as (
        select m.internal_id as internal_id
        from media_people m
        join source on source.name = m.person
        join ${sql.raw(pool)} on ${sql.raw(pool)}.id = m.internal_id
        where m.role = 'studio'
      )
      select m.internal_id as internal_id, count(distinct m.person) as total
      from media_people m
      join shared on shared.internal_id = m.internal_id
      where m.role = 'studio'
      group by m.internal_id`.execute(db);

    for (const row of totals.rows) {
      const counts = candidateCounts(scores, row.internal_id);

      counts.studios = { shared: counts.studios.shared, total: row.total };
    }
  }

  if (blocks.staff.size > 0) {
    const source = [...blocks.staff].map((pair) => {
      const split = pair.indexOf(":");

      return sql`(${pair.slice(0, split)}, ${pair.slice(split + 1)})`;
    });

    const rows = await sql<{
      internal_id: number;
      shared: number;
    }>`with source(person, role) as (values ${sql.join(source, sql`, `)})
      select m.internal_id as internal_id, count(*) as shared
      from media_people m
      join source on source.person = m.person and source.role = m.role
      join ${sql.raw(pool)} on ${sql.raw(pool)}.id = m.internal_id
      where m.role != 'studio'
      group by m.internal_id`.execute(db);

    for (const row of rows.rows) {
      candidateCounts(scores, row.internal_id).staff = {
        shared: row.shared,
        total: 0,
      };
    }

    const totals = await sql<{
      internal_id: number;
      total: number;
    }>`with source(person, role) as (values ${sql.join(source, sql`, `)}),
      shared as (
        select m.internal_id as internal_id
        from media_people m
        join source on source.person = m.person and source.role = m.role
        join ${sql.raw(pool)} on ${sql.raw(pool)}.id = m.internal_id
        where m.role != 'studio'
      )
      select m.internal_id as internal_id, count(*) as total
      from media_people m
      join shared on shared.internal_id = m.internal_id
      where m.role != 'studio'
      group by m.internal_id`.execute(db);

    for (const row of totals.rows) {
      const counts = candidateCounts(scores, row.internal_id);

      counts.staff = { shared: counts.staff.shared, total: row.total };
    }
  }

  return scores;
}

/**
 * returns the block counts for an id, creating zero counts on first touch
 *
 * @param scores - the aggregate map being built
 * @param internalId - the candidate row id
 * @returns the counts for the id
 */
function candidateCounts(
  scores: Map<number, BlockCounts>,
  internalId: number,
): BlockCounts {
  const existing = scores.get(internalId);

  if (existing !== undefined) {
    return existing;
  }

  const fresh = {
    genres: { shared: 0, total: 0 },
    tags: { wsum: 0, shared: 0 },
    studios: { shared: 0, total: 0 },
    staff: { shared: 0, total: 0 },
  };

  scores.set(internalId, fresh);

  return fresh;
}
