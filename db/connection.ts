import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { Kysely, SqliteDialect, sql } from "kysely";

import type { Database as Db } from "./types";

/**
 * applies the schema, idempotent so every boot is safe
 *
 * @param db - the kysely handle
 */
async function migrate(db: Kysely<Db>): Promise<void> {
  let media = db.schema.createTable("media").ifNotExists();

  media = media
    .addColumn("internal_id", "integer", (col) =>
      col.primaryKey().autoIncrement(),
    )
    .addColumn("type", "text", (col) => col.notNull())
    .addColumn("provider", "text", (col) => col.notNull())
    .addColumn("external_id", "text", (col) => col.notNull())
    .addColumn("title_romaji", "text")
    .addColumn("title_english", "text")
    .addColumn("title_native", "text")
    .addColumn("synopsis", "text")
    .addColumn("format", "text")
    .addColumn("status", "text")
    .addColumn("season_year", "integer")
    .addColumn("start_year", "integer")
    .addColumn("country_of_origin", "text")
    .addColumn("cover_url", "text")
    .addColumn("score", "real")
    .addColumn("score_raw", "text")
    .addColumn("popularity", "integer")
    .addColumn("popularity_rank", "integer")
    .addColumn("score_rank", "integer")
    .addColumn("is_adult", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("created_at", "text", (col) =>
      col.notNull().defaultTo(sql`(datetime('now'))`),
    )
    .addColumn("updated_at", "text", (col) => col.notNull());

  await media.execute();

  // the anime and manga mal id spaces are separate namespaces sharing one
  // number range, the two-column unique index collapsed cross-type rows
  // last-wins; the index swap keeps every internal_id in place
  await sql`drop index if exists idx_media_provider_external`.execute(db);

  await db.schema
    .createIndex("idx_media_provider_type_external")
    .ifNotExists()
    .on("media")
    .columns(["provider", "type", "external_id"])
    .unique()
    .execute();

  await db.schema
    .createIndex("idx_media_type_popularity")
    .ifNotExists()
    .on("media")
    .columns(["type", "popularity"])
    .execute();

  await db.schema
    .createIndex("idx_media_type_score")
    .ifNotExists()
    .on("media")
    .columns(["type", "score"])
    .execute();

  let ids = db.schema.createTable("media_ids").ifNotExists();

  ids = ids
    .addColumn("internal_id", "integer", (col) =>
      col.references("media.internal_id").notNull(),
    )
    .addColumn("provider", "text", (col) => col.notNull())
    .addColumn("external_id", "text", (col) => col.notNull());

  await ids.execute();

  await db.schema
    .createIndex("idx_media_ids_provider_external")
    .ifNotExists()
    .on("media_ids")
    .columns(["provider", "external_id"])
    .execute();

  await db.schema
    .createIndex("idx_media_ids_internal")
    .ifNotExists()
    .on("media_ids")
    .column("internal_id")
    .execute();

  // media_ids shipped without a unique key, so repeated rebuilds appended
  // duplicate claim rows; dedupe once before the claim index lands
  const claimIndex = await sql<{ name: string }>`
    select name from sqlite_master
    where type = 'index' and name = 'idx_media_ids_claim'
  `.execute(db);

  if (claimIndex.rows.length === 0) {
    await sql`
      delete from media_ids
      where rowid not in (
        select min(rowid) from media_ids
        group by provider, external_id, internal_id
      )
    `.execute(db);
  }

  await db.schema
    .createIndex("idx_media_ids_claim")
    .ifNotExists()
    .on("media_ids")
    .columns(["provider", "external_id", "internal_id"])
    .unique()
    .execute();

  // score_rank shipped after the first schema, so databases created before
  // it need the column added once
  const mediaColumns = await sql<{ name: string }>`
    select name from pragma_table_info('media')
  `.execute(db);

  if (mediaColumns.rows.every((row) => row.name !== "score_rank")) {
    await sql`alter table media add column score_rank integer`.execute(db);
  }

  let genres = db.schema.createTable("media_genres").ifNotExists();

  genres = genres
    .addColumn("internal_id", "integer", (col) =>
      col.references("media.internal_id").notNull(),
    )
    .addColumn("canonical_id", "text", (col) => col.notNull())
    .addColumn("provider", "text", (col) => col.notNull())
    .addColumn("raw", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("pk_media_genres", [
      "internal_id",
      "canonical_id",
    ]);

  await genres.execute();

  let tags = db.schema.createTable("media_tags").ifNotExists();

  tags = tags
    .addColumn("internal_id", "integer", (col) =>
      col.references("media.internal_id").notNull(),
    )
    .addColumn("canonical_id", "text")
    .addColumn("provider", "text", (col) => col.notNull())
    .addColumn("raw", "text", (col) => col.notNull())
    .addColumn("rank", "integer")
    .addPrimaryKeyConstraint("pk_media_tags", [
      "internal_id",
      "provider",
      "raw",
    ]);

  await tags.execute();

  await db.schema
    .createIndex("idx_media_tags_canonical")
    .ifNotExists()
    .on("media_tags")
    .column("canonical_id")
    .execute();

  let people = db.schema.createTable("media_people").ifNotExists();

  people = people
    .addColumn("internal_id", "integer", (col) =>
      col.references("media.internal_id").notNull(),
    )
    .addColumn("person", "text", (col) => col.notNull())
    .addColumn("role", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("pk_media_people", [
      "internal_id",
      "person",
      "role",
    ]);

  await people.execute();

  await db.schema
    .createIndex("idx_media_people_person")
    .ifNotExists()
    .on("media_people")
    .column("person")
    .execute();

  // mal stats moved to a composite key over (mal id, media type): the anime
  // and manga id spaces are separate namespaces sharing one number range.
  // the table is derived, the sidecar jsonl stays the source of truth, so a
  // schema from before the type column drops and re-ingests
  const malStatsColumns = await sql<{ name: string }>`
    select name from pragma_table_info('media_mal_stats')
  `.execute(db);

  if (
    malStatsColumns.rows.length > 0 &&
    malStatsColumns.rows.every((row) => row.name !== "type")
  ) {
    await sql`drop table media_mal_stats`.execute(db);
  }

  let malStats = db.schema.createTable("media_mal_stats").ifNotExists();

  malStats = malStats
    .addColumn("mal_id", "text", (col) => col.notNull())
    .addColumn("type", "text", (col) => col.notNull())
    .addColumn("score", "real")
    .addColumn("scored_by", "integer")
    .addColumn("rank", "integer")
    .addColumn("popularity", "integer")
    .addColumn("members", "integer")
    .addColumn("title_japanese", "text")
    .addColumn("source", "text", (col) => col.notNull())
    .addColumn("error", "text")
    .addPrimaryKeyConstraint("media_mal_stats_pk", ["mal_id", "type"]);

  await malStats.execute();

  // embeddings are keyed by work row so a rebuild orphans them by design,
  // the ci embed slot re-embeds the full catalog each monday
  let mediaEmbeddings = db.schema.createTable("media_embeddings").ifNotExists();

  mediaEmbeddings = mediaEmbeddings
    .addColumn("internal_id", "integer", (col) => col.primaryKey())
    .addColumn("vector", "blob", (col) => col.notNull());

  await mediaEmbeddings.execute();

  let library = db.schema.createTable("library").ifNotExists();

  library = library
    .addColumn("internal_id", "integer", (col) =>
      col.primaryKey().references("media.internal_id"),
    )
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("score", "real")
    .addColumn("progress", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("needs_review", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("user_modified_at", "text")
    .addColumn("created_at", "text", (col) =>
      col.notNull().defaultTo(sql`(datetime('now'))`),
    )
    .addColumn("updated_at", "text", (col) => col.notNull());

  await library.execute();

  let sources = db.schema.createTable("library_sources").ifNotExists();

  sources = sources
    .addColumn("id", "integer", (col) => col.primaryKey().autoIncrement())
    .addColumn("internal_id", "integer", (col) =>
      col.references("library.internal_id").notNull(),
    )
    .addColumn("source", "text", (col) => col.notNull())
    .addColumn("source_ref", "text", (col) => col.notNull())
    .addColumn("status", "text")
    .addColumn("score", "real")
    .addColumn("progress", "integer")
    .addColumn("imported_at", "text", (col) => col.notNull());

  await sources.execute();

  await db.schema
    .createIndex("idx_library_sources_internal")
    .ifNotExists()
    .on("library_sources")
    .column("internal_id")
    .execute();

  let review = db.schema.createTable("review_queue").ifNotExists();

  review = review
    .addColumn("id", "integer", (col) => col.primaryKey().autoIncrement())
    .addColumn("raw_title", "text", (col) => col.notNull())
    .addColumn("source", "text", (col) => col.notNull())
    .addColumn("source_ref", "text")
    .addColumn("media_type", "text")
    .addColumn("candidates", "text", (col) => col.notNull())
    .addColumn("resolved_internal_id", "integer")
    .addColumn("resolved", "integer", (col) => col.notNull().defaultTo(0));

  await review.execute();

  await db.schema
    .createTable("meta")
    .ifNotExists()
    .addColumn("key", "text", (col) => col.primaryKey())
    .addColumn("value", "text", (col) => col.notNull())
    .execute();
}

/**
 * opens the catalog database
 *
 * creates parent dirs, applies the schema idempotently, enables WAL and
 * foreign keys. kysely over better-sqlite3: sync driver under an async api
 *
 * @param path - sqlite file path, from config.dataDir
 * @returns the kysely handle
 */
export async function openDb(path: string): Promise<Kysely<Db>> {
  mkdirSync(dirname(path), { recursive: true });

  const sqlite = new Database(path);

  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("synchronous = normal");
  sqlite.pragma("cache_size = -65536");
  sqlite.pragma("mmap_size = 1073741824");

  const db = new Kysely<Db>({
    dialect: new SqliteDialect({ database: sqlite }),
  });

  await migrate(db);

  return db;
}
