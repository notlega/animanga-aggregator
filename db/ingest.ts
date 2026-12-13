import type { Taxonomy } from "@libs/taxonomy";
import type { Insertable, Kysely, Transaction } from "kysely";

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
 * @param trx - the ingest transaction
 * @param entry - the normalised entry to persist
 * @returns the internal row id
 */
async function upsertMedia(
  trx: Transaction<Database>,
  entry: NormalisedEntry,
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
    updated_at: new Date().toISOString(),
  };

  const inserted = await trx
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
 * (the crosswalk), rebuilds feature rows, maps genres and tags through the
 * taxonomy. unmapped tags are counted for the curation report
 *
 * @param entry - a normalised entry from any provider
 * @param ctx - database handle, taxonomy and running stats
 */
export async function ingestEntry(
  entry: NormalisedEntry,
  ctx: IngestContext,
): Promise<void> {
  await ctx.db.transaction().execute(async (trx) => {
    const internalId = await upsertMedia(trx, entry);

    await trx
      .insertInto("media_ids")
      .values({
        internal_id: internalId,
        provider: entry.provider,
        external_id: entry.externalId,
      })
      .onConflict((oc) => oc.doNothing())
      .execute();

    for (const [provider, externalId] of Object.entries(entry.refs)) {
      await trx
        .insertInto("media_ids")
        .values({ internal_id: internalId, provider, external_id: externalId })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    await trx
      .deleteFrom("media_genres")
      .where("internal_id", "=", internalId)
      .execute();
    await trx
      .deleteFrom("media_tags")
      .where("internal_id", "=", internalId)
      .execute();
    await trx
      .deleteFrom("media_people")
      .where("internal_id", "=", internalId)
      .execute();

    for (const genre of entry.genres) {
      const match = ctx.taxonomy.match(entry.provider, genre);

      if (match !== null) {
        await trx
          .insertInto("media_genres")
          .values({
            internal_id: internalId,
            canonical_id: match.id,
            provider: entry.provider,
            raw: genre,
          })
          .onConflict((oc) => oc.doNothing())
          .execute();
      }
    }

    for (const tag of entry.tags) {
      const match = ctx.taxonomy.match(entry.provider, tag.name);

      if (match === null) {
        ctx.stats.unmappedTags.set(
          tag.name,
          (ctx.stats.unmappedTags.get(tag.name) ?? 0) + 1,
        );
      }

      await trx
        .insertInto("media_tags")
        .values({
          internal_id: internalId,
          canonical_id: match?.id ?? null,
          provider: entry.provider,
          raw: tag.name,
          rank: tag.rank,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    for (const person of entry.staff) {
      await trx
        .insertInto("media_people")
        .values({
          internal_id: internalId,
          person: person.name,
          role: person.role,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    for (const studio of entry.studios) {
      await trx
        .insertInto("media_people")
        .values({ internal_id: internalId, person: studio, role: "studio" })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  });
}
