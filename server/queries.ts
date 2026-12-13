import type { Database, LibraryStatus } from "@db/types";
import { PAGE_SIZE } from "@libs/consts";
import type { Kysely } from "kysely";

export { PAGE_SIZE };

export interface BrowseRow {
  internal_id: number;
  provider: string;
  type: string;
  title: string;
  cover_url: string | null;
  score: number | null;
  popularity: number | null;
}

export interface BrowseResult {
  rows: BrowseRow[];
  total: number;
}

export interface LibraryRow {
  internal_id: number;

  status: LibraryStatus;
  score: number | null;
  progress: number;
  needs_review: number;
  user_modified_at: string | null;
  title: string | null;
  cover_url: string | null;
  type: string | null;
  sources: {
    source: string;
    source_ref: string;
    status: LibraryStatus | null;
    score: number | null;
    progress: number | null;
  }[];
}

export interface ReviewQueueRow {
  id: number;
  raw_title: string;
  source: string;
  source_ref: string | null;
  media_type: string | null;
  candidates: number[];
  resolved: number;
}

export interface MediaDetail {
  media: {
    internal_id: number;
    provider: string;
    external_id: string;
    type: string;
    title_romaji: string | null;
    title_english: string | null;
    title_native: string | null;
    synopsis: string | null;
    format: string | null;
    status: string | null;
    season_year: number | null;
    start_year: number | null;
    country_of_origin: string | null;
    cover_url: string | null;
    score: number | null;
    popularity: number | null;
  };
  genres: string[];
  tags: { raw: string; rank: number | null }[];
  people: { person: string; role: string }[];
  refs: { provider: string; external_id: string }[];
}

/**
 * picks the first non-null title from the three title columns
 *
 * @param row - any row carrying the three title columns
 * @returns display title, "untitled" when all are null
 */
export function pickTitle(row: {
  title_romaji: string | null;
  title_english: string | null;
  title_native: string | null;
}): string {
  return (
    row.title_romaji ?? row.title_english ?? row.title_native ?? "untitled"
  );
}

/**
 * popularity-ordered page of the catalog
 *
 * @param db - open catalog database
 * @param page - one-based page number
 * @returns rows plus the total catalog size
 */
export async function browsePage(
  db: Kysely<Database>,
  page: number,
): Promise<BrowseResult> {
  const offset = (page - 1) * PAGE_SIZE;

  const [rows, total] = await Promise.all([
    db
      .selectFrom("media")
      .select([
        "internal_id",
        "provider",
        "type",
        "title_romaji",
        "title_english",
        "title_native",
        "cover_url",
        "score",
        "popularity",
      ])
      .orderBy("popularity", "desc")
      .orderBy("internal_id", "asc")
      .offset(offset)
      .limit(PAGE_SIZE)
      .execute(),
    db
      .selectFrom("media")
      .select((eb) => eb.fn.countAll<number>().as("total"))
      .executeTakeFirstOrThrow(),
  ]);

  return {
    rows: rows.map((row) => ({ ...row, title: pickTitle(row) })),
    total: Number(total.total),
  };
}

/**
 * full detail join for one work, raw label lists included
 *
 * @param db - open catalog database
 * @param internalId - the work to load
 * @returns detail block or null when the id is unknown
 */
export async function mediaDetail(
  db: Kysely<Database>,
  internalId: number,
): Promise<MediaDetail | null> {
  const media = await db
    .selectFrom("media")
    .select([
      "internal_id",
      "provider",
      "external_id",
      "type",
      "title_romaji",
      "title_english",
      "title_native",
      "synopsis",
      "format",
      "status",
      "season_year",
      "start_year",
      "country_of_origin",
      "cover_url",
      "score",
      "popularity",
    ])
    .where("internal_id", "=", internalId)
    .executeTakeFirst();

  if (media === undefined) {
    return null;
  }

  const [genres, tags, people, refs] = await Promise.all([
    db
      .selectFrom("media_genres")
      .select(["raw"])
      .where("internal_id", "=", internalId)
      .orderBy("raw", "asc")
      .execute(),
    db
      .selectFrom("media_tags")
      .select(["raw", "rank"])
      .where("internal_id", "=", internalId)
      .orderBy("rank", "desc")
      .execute(),
    db
      .selectFrom("media_people")
      .select(["person", "role"])
      .where("internal_id", "=", internalId)
      .execute(),
    db
      .selectFrom("media_ids")
      .select(["provider", "external_id"])
      .where("internal_id", "=", internalId)
      .execute(),
  ]);

  return {
    media,
    genres: genres.map((row) => row.raw),
    tags,
    people,
    refs,
  };
}

/**
 * merged library view with per-source facts, optionally filtered by title
 *
 * the filter is a case-insensitive LIKE on all three title columns, sqlite
 * LIKE only folds ascii so kana titles match by exact substring
 *
 * @param db - open catalog database
 * @param query - optional title substring, null means unfiltered
 * @returns matching library rows with titles and sources
 */
export async function libraryList(
  db: Kysely<Database>,
  query: string | null = null,
): Promise<LibraryRow[]> {
  const pattern = query === null ? null : `%${query}%`;

  const rows = await db
    .selectFrom("library as l")
    .innerJoin("media as m", "m.internal_id", "l.internal_id")
    .select([
      "l.internal_id",
      "l.status",
      "l.score",
      "l.progress",
      "l.needs_review",
      "l.user_modified_at",
      "m.title_romaji",
      "m.title_english",
      "m.title_native",
      "m.cover_url",
      "m.type",
    ])
    .$if(pattern !== null, (qb) =>
      qb.where((eb) =>
        eb.or([
          eb("m.title_romaji", "like", pattern),
          eb("m.title_english", "like", pattern),
          eb("m.title_native", "like", pattern),
        ]),
      ),
    )
    .orderBy("needs_review", "desc")
    .orderBy("l.internal_id", "asc")
    .execute();

  const sources = await db.selectFrom("library_sources").selectAll().execute();
  const byId = new Map<number, LibraryRow["sources"]>();

  for (const source of sources) {
    const list = byId.get(source.internal_id) ?? [];

    list.push({
      source: source.source,
      source_ref: source.source_ref,
      status: source.status,
      score: source.score,
      progress: source.progress,
    });
    byId.set(source.internal_id, list);
  }

  return rows.map((row) => ({
    internal_id: row.internal_id,
    status: row.status,
    score: row.score,
    progress: row.progress,
    needs_review: row.needs_review,
    user_modified_at: row.user_modified_at,
    title: pickTitle(row),
    cover_url: row.cover_url,
    type: row.type,
    sources: byId.get(row.internal_id) ?? [],
  }));
}

/**
 * unresolved review queue rows, best candidates first
 *
 * @param db - open catalog database
 * @returns pending queue entries
 */
export async function reviewQueueList(
  db: Kysely<Database>,
): Promise<ReviewQueueRow[]> {
  const rows = await db
    .selectFrom("review_queue")
    .select([
      "id",
      "raw_title",
      "source",
      "source_ref",
      "media_type",
      "candidates",
      "resolved",
    ])
    .where("resolved", "=", 0)
    .orderBy("id", "asc")
    .execute();

  return rows.map((row) => {
    // sqlite returns the text column raw even though kysely types it parsed
    const raw = row.candidates;
    const candidates =
      typeof raw === "string" ? (JSON.parse(raw) as number[]) : (raw ?? []);

    return { ...row, candidates };
  });
}
