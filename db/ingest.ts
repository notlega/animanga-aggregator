import type { Taxonomy } from "@libs/taxonomy";
import { type Insertable, type Kysely, sql } from "kysely";

import type { NormalisedEntry } from "../crawl/types";
import type { Database, MediaTable } from "./types";

export interface IngestStats {
  /** entries ingested this build */
  entries: number;

  /** raw tag labels with no taxonomy match, by frequency */
  unmappedTags: Map<string, number>;
}

export interface IngestContext {
  /** database handle */
  db: Kysely<Database>;

  /** loaded taxonomy for label mapping */
  taxonomy: Taxonomy;

  /** running build stats */
  stats: IngestStats;
}

/**
 * upserts the media row and returns its row id
 *
 * @param db - the transaction or connection to write on
 * @param entry - the normalised entry to persist
 * @returns the internal row id
 */
async function upsertMedia(
  db: Kysely<Database>,
  entry: NormalisedEntry,
  isAdult: boolean,
): Promise<number> {
  const row: Insertable<MediaTable> = {
    type: entry.type,
    provider: entry.provider,
    external_id: entry.externalId,
    title_romaji: entry.titles.romaji === "" ? null : entry.titles.romaji,
    title_english: entry.titles.english,
    title_native: entry.titles.native,
    synopsis: entry.synopsis,
    format: entry.format,
    status: entry.status,
    season_year: entry.seasonYear,
    start_year: entry.startYear,
    country_of_origin: entry.country,
    cover_url: entry.coverUrl,
    score: entry.score,
    score_raw: entry.scoreRaw === null ? null : JSON.stringify(entry.scoreRaw),
    popularity: entry.popularity,
    popularity_rank: entry.popularityRank,
    is_adult: isAdult ? 1 : 0,
    updated_at: new Date().toISOString(),
  };

  const inserted = await db
    .insertInto("media")
    .values(row)
    .onConflict((oc) =>
      oc.columns(["provider", "external_id"]).doUpdateSet({
        type: (eb) => eb.ref("excluded.type"),
        title_romaji: (eb) => eb.ref("excluded.title_romaji"),
        title_english: (eb) => eb.ref("excluded.title_english"),
        title_native: (eb) => eb.ref("excluded.title_native"),
        synopsis: (eb) => eb.ref("excluded.synopsis"),
        format: (eb) => eb.ref("excluded.format"),
        status: (eb) => eb.ref("excluded.status"),
        season_year: (eb) => eb.ref("excluded.season_year"),
        start_year: (eb) => eb.ref("excluded.start_year"),
        country_of_origin: (eb) => eb.ref("excluded.country_of_origin"),
        cover_url: (eb) => eb.ref("excluded.cover_url"),
        score: (eb) => eb.ref("excluded.score"),
        score_raw: (eb) => eb.ref("excluded.score_raw"),
        popularity: (eb) => eb.ref("excluded.popularity"),
        popularity_rank: (eb) => eb.ref("excluded.popularity_rank"),
        is_adult: (eb) => eb.ref("excluded.is_adult"),
        updated_at: (eb) => eb.ref("excluded.updated_at"),
      }),
    )
    .returning("internal_id")
    .executeTakeFirstOrThrow();

  return inserted.internal_id;
}

/**
 * ingests one normalised entry
 *
 * upserts the media row on (provider, external_id), links refs into media_ids
 * (the crosswalk), writes feature rows, maps genres and tags through the
 * taxonomy. unmapped tags are counted for the curation report
 *
 * the build truncates the feature tables before ingesting, so entries only
 * insert here and no per-entry deletes happen
 *
 * statements run inside a savepoint: standalone on an autocommit handle
 * sqlite treats release as commit, so the entry stays atomic; inside a
 * caller transaction like ingestChunk the savepoint joins it and costs no
 * extra fsync
 *
 * @param entry - a normalised entry from any provider
 * @param ctx - database handle, taxonomy and running stats
 */
export async function ingestEntry(
  entry: NormalisedEntry,
  ctx: IngestContext,
): Promise<void> {
  await sql`savepoint ingest_entry`.execute(ctx.db);

  try {
    const genreMatches = entry.genres.map((genre) => ({
      label: genre,
      match: ctx.taxonomy.match(entry.provider, genre),
    }));

    const tagMatches = entry.tags.map((tag) => ({
      name: tag.name,
      rank: tag.rank,
      match: ctx.taxonomy.match(entry.provider, tag.name),
    }));

    const taxonomyAdult =
      genreMatches.some((genre) => genre.match?.adult === true) ||
      tagMatches.some((tag) => tag.match?.adult === true);

    const isAdult =
      entry.isAdult === true || (entry.isAdult === undefined && taxonomyAdult);

    const internalId = await upsertMedia(ctx.db, entry, isAdult);

    const claimRows = [
      {
        internal_id: internalId,
        provider: entry.provider,
        external_id: entry.externalId,
      },
      ...Object.entries(entry.refs).map(([provider, externalId]) => ({
        internal_id: internalId,
        provider,
        external_id: externalId,
      })),
    ];

    await ctx.db
      .insertInto("media_ids")
      .values(claimRows)
      .onConflict((oc) => oc.doNothing())
      .execute();

    const genreRows = genreMatches.flatMap((genre) =>
      genre.match === null
        ? []
        : [
            {
              internal_id: internalId,
              canonical_id: genre.match.id,
              provider: entry.provider,
              raw: genre.label,
            },
          ],
    );

    if (genreRows.length > 0) {
      await ctx.db
        .insertInto("media_genres")
        .values(genreRows)
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    for (const { name, match } of tagMatches) {
      if (match === null) {
        ctx.stats.unmappedTags.set(
          name,
          (ctx.stats.unmappedTags.get(name) ?? 0) + 1,
        );
      }
    }

    const tagRows = tagMatches.map((tag) => ({
      internal_id: internalId,
      canonical_id: tag.match?.id ?? null,
      provider: entry.provider,
      raw: tag.name,
      rank: tag.rank,
    }));

    if (tagRows.length > 0) {
      await ctx.db
        .insertInto("media_tags")
        .values(tagRows)
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    const peopleRows = [
      ...entry.staff.map((person) => ({
        internal_id: internalId,
        person: person.name,
        role: person.role,
      })),
      ...entry.studios.map((studio) => ({
        internal_id: internalId,
        person: studio,
        role: "studio",
      })),
    ];

    if (peopleRows.length > 0) {
      await ctx.db
        .insertInto("media_people")
        .values(peopleRows)
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    await sql`release savepoint ingest_entry`.execute(ctx.db);
  } catch (error) {
    await sql`rollback to savepoint ingest_entry`.execute(ctx.db);

    throw error;
  }
}
