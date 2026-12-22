import type { ColumnType, Generated, JSONColumnType } from "kysely";

export interface MediaTable {
  /** row id, database generated */
  internal_id: Generated<number>;

  /** anime or manga */
  type: string;

  /** owning provider namespace */
  provider: string;

  /** id in the owning provider namespace */
  external_id: string;

  title_romaji: string | null;
  title_english: string | null;
  title_native: string | null;
  synopsis: string | null;

  /** canonical lowercase enum */
  format: string | null;

  /** canonical lowercase enum */
  status: string | null;
  season_year: number | null;
  start_year: number | null;

  /** iso country code of origin, JP manga, KR manhwa, CN/TW manhua */
  country_of_origin: string | null;

  /** remote cover image url, hotlinked at render time */
  cover_url: string | null;

  /** provider aggregate mapped to 0-100, display only */
  score: number | null;

  /** json serialised scoreRaw block */
  score_raw: string | null;

  /** absolute popularity count where the provider publishes one */
  popularity: number | null;

  /** provider rank where no count exists, raw input only */
  popularity_rank: number | null;

  /** competition rank by score within provider and type, derived per build */
  score_rank: number | null;

  /** derived at ingest from adult-flagged taxonomy genres and tags */
  is_adult: ColumnType<number, number | undefined, number | undefined>;

  /** database clock, never written by us */
  created_at: ColumnType<string, never, never>;

  /** iso timestamp, written on every upsert */
  updated_at: ColumnType<string, string, string>;
}

export interface MediaIdsTable {
  /** owning media row */
  internal_id: number;

  /** id namespace */
  provider: string;

  /** id inside the namespace */
  external_id: string;
}

export interface MediaGenresTable {
  /** owning media row */
  internal_id: number;

  /** taxonomy entry id */
  canonical_id: string;

  /** provider the raw label came from */
  provider: string;

  /** raw label text */
  raw: string;
}

export interface MediaTagsTable {
  /** owning media row */
  internal_id: number;

  /** taxonomy entry id, null means unmapped */
  canonical_id: string | null;

  /** provider the raw label came from */
  provider: string;

  /** raw label text */
  raw: string;

  /** provider confidence rank 0-100, null where absent */
  rank: number | null;
}

export interface MediaPeopleTable {
  /** owning media row */
  internal_id: number;

  /** person name or studio name */
  person: string;

  /** staff role or "studio" */
  role: string;
}

/** canonical user library statuses, single source for the union */
export const LIBRARY_STATUSES = [
  "watching",
  "reading",
  "completed",
  "on_hold",
  "dropped",
  "planning",
] as const;

/** canonical user library status */
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];

export interface LibraryTable {
  /** the catalog work this row tracks, one row per work */
  internal_id: number;

  status: LibraryStatus;

  /** user score 0-10, null when unrated */
  score: number | null;

  /** episodes or chapters consumed */
  progress: Generated<number>;

  /** 1 when sources disagree, cleared after ui resolution */
  needs_review: Generated<number>;

  /** set when the user edits the row manually, protects it from re-imports */
  user_modified_at: string | null;

  /** database clock, never written by us */
  created_at: ColumnType<string, never, never>;

  /** iso timestamp, written on every upsert */
  updated_at: ColumnType<string, string, string>;
}

export interface LibrarySourcesTable {
  /** row id, database generated */
  id: Generated<number>;

  /** owning library row */
  internal_id: number;

  /** import source, "mal" or "tachiyomi" */
  source: string;

  /** source specific reference, e.g. the mal id */
  source_ref: string;

  /** status as reported by the source, null when absent */
  status: LibraryStatus | null;

  /** score as reported by the source, null when absent */
  score: number | null;

  /** progress as reported by the source, null when absent */
  progress: number | null;

  /** iso timestamp of the import that wrote this row */
  imported_at: ColumnType<string, string, never>;
}

export interface ReviewQueueTable {
  /** row id, database generated */
  id: Generated<number>;

  /** raw title from the import file */
  raw_title: string;

  /** import source, "mal" or "tachiyomi" */
  source: string;

  /** source specific reference, null when the source has none */
  source_ref: string | null;

  /** anime or manga, null when the source gives no type */
  media_type: string | null;

  /** candidate internal ids, best match first */
  candidates: JSONColumnType<number[]>;

  /** internal id set when the user confirms a match */
  resolved_internal_id: number | null;

  /** 1 once the user confirmed or rejected the match */
  resolved: number;
}

export interface MetaTable {
  /** stat key */
  key: string;

  /** stat value */
  value: string;
}

export interface MalStatsTable {
  /** mal id the stats belong to */
  mal_id: string;

  /** media type of the mal namespace the id belongs to */
  type: "anime" | "manga";

  /** provider mean on the mal 0-10 scale, null on permanent failure */
  score: number | null;

  /** user count behind the score */
  scored_by: number | null;

  /** mal rank by score */
  rank: number | null;

  /** mal popularity rank */
  popularity: number | null;

  /** member count */
  members: number | null;

  /** native title */
  title_japanese: string | null;

  /** lane that produced the row */
  source: string;

  /** permanent-failure marker, "not_found" where the mal id is dead */
  error: string | null;
}

export interface MediaEmbeddingsTable {
  /** owning work row */
  internal_id: Generated<number>;

  /** int8 quantised unit vector, 4 byte little endian scale then 384 one byte dims */
  vector: Buffer;
}

export interface Database {
  media: MediaTable;
  media_ids: MediaIdsTable;
  media_genres: MediaGenresTable;
  media_tags: MediaTagsTable;
  media_people: MediaPeopleTable;
  media_mal_stats: MalStatsTable;
  media_embeddings: MediaEmbeddingsTable;
  library: LibraryTable;
  library_sources: LibrarySourcesTable;
  review_queue: ReviewQueueTable;
  meta: MetaTable;
}
