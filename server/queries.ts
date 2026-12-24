import type {
  Database,
  LibraryStatus,
  LibraryTable,
  MediaTable,
} from "@db/types";
import {
  BROWSE_SORTS,
  type BrowseSort,
  CATALOG_SORTS,
  type CatalogSort,
  type LibrarySort,
  MEDIA_TYPES,
  PAGE_SIZE,
} from "@libs/consts";
import type { Kysely, SelectQueryBuilder } from "kysely";
import { sql } from "kysely";
import { z } from "zod";

export { PAGE_SIZE };

/** facets usable on both the search and the browse surfaces */
export const CatalogFiltersSchema = z
  .object({
    type: z.enum(["anime", "manga"]).optional(),
    format: z.string().min(1).max(30).optional(),
    status: z.string().min(1).max(30).optional(),
    country: z
      .string()
      .length(2)
      .transform((value) => value.toUpperCase())
      .optional(),
    genres: z.array(z.string().min(1).max(60)).max(20).optional(),
    genreMode: z.enum(["any", "all"]).optional(),
    genresNot: z.array(z.string().min(1).max(60)).max(20).optional(),
    yearFrom: z.number().int().min(1917).max(2100).optional(),
    yearTo: z.number().int().min(1917).max(2100).optional(),
    minScore: z.number().int().min(0).max(100).optional(),
    nsfw: z.boolean().optional(),
  })
  .optional();

export type CatalogFilters = NonNullable<z.infer<typeof CatalogFiltersSchema>>;

/** orders the search pool, relevance preserves the minisearch rank */
export const CatalogSortSchema = z.enum(CATALOG_SORTS);

export type { CatalogSort };

/** orders the browse surface, no query means relevance has no meaning */
export const BrowseSortSchema = z.enum(BROWSE_SORTS);

export type { BrowseSort };

/** largest title-match pool the search procedure pulls before sql filtering */
export const SEARCH_POOL = 500;

export interface BrowseRow {
  internal_id: number;

  provider: string;
  type: string;
  title: string;
  cover_url: string | null;
  score: number | null;
  popularity: number | null;
  is_adult: number;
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
  is_adult: number;
  sources: {
    source: string;
    source_ref: string;
    status: LibraryStatus | null;
    score: number | null;
    progress: number | null;
  }[];
}

export interface LibraryResult {
  /** clean rows on the requested page, needs_review excluded */
  rows: LibraryRow[];

  /** clean row count matching the title filter */
  total: number;

  /** every needs_review row within the enabled types */
  conflicts: LibraryRow[];
}

export interface QueueCandidate {
  internal_id: number;

  title: string | null;
  cover_url: string | null;
  type: string | null;
  score: number | null;
}

export interface ReviewQueueRow {
  id: number;

  raw_title: string;
  source: string;
  source_ref: string | null;
  media_type: string | null;
  candidates: QueueCandidate[];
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
    popularity_rank: number | null;
    score_rank: number | null;
    score_scale: number | null;
    score_votes: number | null;
    is_adult: number;
  };
  genres: string[];
  tags: { raw: string; rank: number | null }[];
  people: { person: string; role: string }[];
  refs: { provider: string; external_id: string }[];
  mal_stats: {
    score: number | null;
    scored_by: number | null;
    rank: number | null;
    popularity: number | null;
    members: number | null;
    title_japanese: string | null;
  } | null;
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
 * reads the display scale and vote count out of the stored score raw json
 *
 * providers disagree on scale (0-100 weighted, 0-10 plain, harsh anidb
 * 1-10), so the header shows the scale beside the score; malformed json
 * degrades to nulls
 *
 * @param raw - the score_raw json string
 * @returns the scale and vote count, nulls when absent
 */
function parseScoreMeta(raw: string | null): {
  scale: number | null;
  votes: number | null;
} {
  if (raw === null) {
    return { scale: null, votes: null };
  }

  try {
    const parsed = JSON.parse(raw) as { scale?: unknown; votes?: unknown };

    return {
      scale: typeof parsed.scale === "number" ? parsed.scale : null,
      votes: typeof parsed.votes === "number" ? parsed.votes : null,
    };
  } catch {
    return { scale: null, votes: null };
  }
}

/**
 * applies the shared catalog filters to a media select
 *
 * year filters compare against coalesce(season_year, start_year) because
 * anime carries season_year and manga only start_year
 *
 * @param qb - the media select being built
 * @param filters - the facet values to constrain by
 * @param enabledTypes - the media types the site scope allows
 * @returns the constrained select
 */
function withCatalogFilters<T extends Record<string, unknown>>(
  qb: SelectQueryBuilder<Database, "media", T>,
  filters: CatalogFilters,
  enabledTypes: readonly string[],
): SelectQueryBuilder<Database, "media", T> {
  const {
    type,
    format,
    status,
    country,
    genres,
    genreMode,
    genresNot,
    yearFrom,
    yearTo,
    minScore,
  } = filters;

  const nsfw = filters.nsfw === true;

  let filtered = qb;

  if (!nsfw) {
    filtered = filtered.where("is_adult", "=", 0);
  }

  filtered = filtered.where("type", "in", [...enabledTypes]);

  if (type !== undefined) {
    filtered = filtered.where("type", "=", type);
  }

  if (format !== undefined) {
    filtered = filtered.where("format", "=", format);
  }

  if (status !== undefined) {
    filtered = filtered.where("status", "=", status);
  }

  if (country !== undefined) {
    filtered = filtered.where("country_of_origin", "=", country);
  }

  if (genres !== undefined && genres.length > 0) {
    filtered =
      genreMode === "all"
        ? filtered.where("internal_id", "in", (eb) =>
            eb
              .selectFrom("media_genres")
              .select("internal_id")
              .where("canonical_id", "in", genres)
              .groupBy("internal_id")
              .having((eb) => eb.fn.count("canonical_id"), "=", genres.length),
          )
        : filtered.where("internal_id", "in", (eb) =>
            eb
              .selectFrom("media_genres")
              .select("internal_id")
              .where("canonical_id", "in", genres),
          );
  }

  if (genresNot !== undefined && genresNot.length > 0) {
    filtered = filtered.where("internal_id", "not in", (eb) =>
      eb
        .selectFrom("media_genres")
        .select("internal_id")
        .where("canonical_id", "in", genresNot),
    );
  }

  if (yearFrom !== undefined) {
    filtered = filtered.where(
      (eb) => eb.fn.coalesce("season_year", "start_year"),
      ">=",
      yearFrom,
    );
  }

  if (yearTo !== undefined) {
    filtered = filtered.where(
      (eb) => eb.fn.coalesce("season_year", "start_year"),
      "<=",
      yearTo,
    );
  }

  if (minScore !== undefined) {
    filtered = filtered.where("score", ">=", minScore);
  }

  return filtered;
}

/**
 * popularity, score or year ordering with a stable id tiebreaker
 *
 * @param qb - the media select being built
 * @param sort - the requested order
 * @returns the ordered select
 */
function withCatalogOrder<T extends Record<string, unknown>>(
  qb: SelectQueryBuilder<Database, "media", T>,
  sort: "popularity" | "score" | "year",
): SelectQueryBuilder<Database, "media", T> {
  if (sort === "score") {
    return qb.orderBy("score", "desc").orderBy("internal_id", "asc");
  }

  if (sort === "year") {
    return qb
      .orderBy((eb) => eb.fn.coalesce("season_year", "start_year"), "desc")
      .orderBy("internal_id", "asc");
  }

  return qb.orderBy("popularity", "desc").orderBy("internal_id", "asc");
}

/**
 * filtered page of the catalog in the requested order
 *
 * @param db - open catalog database
 * @param page - one-based page number
 * @param filters - facet values, null means unfiltered
 * @param sort - result order, popularity by default
 * @returns rows plus the total matching size
 */
export async function browsePage(
  db: Kysely<Database>,
  page: number,
  filters: CatalogFilters | null = null,
  sort: BrowseSort = "popularity",
  enabledTypes: readonly string[] = MEDIA_TYPES,
): Promise<BrowseResult> {
  const offset = (page - 1) * PAGE_SIZE;

  const [rows, total] = await Promise.all([
    withCatalogOrder(
      withCatalogFilters(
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
            "is_adult",
          ]),
        filters ?? {},
        enabledTypes,
      ),
      sort,
    )
      .offset(offset)
      .limit(PAGE_SIZE)
      .execute(),
    withCatalogFilters(db.selectFrom("media"), filters ?? {}, enabledTypes)
      .select((eb) => eb.fn.countAll<number>().as("total"))
      .executeTakeFirstOrThrow(),
  ]);

  return {
    rows: rows.map((row) => ({ ...row, title: pickTitle(row) })),
    total: Number(total.total),
  };
}

/**
 * filters and orders the title-match pool from the search index
 *
 * relevance keeps the minisearch rank through a case expression, any other
 * sort orders in sql
 *
 * @param db - open catalog database
 * @param ids - minisearch hit ids, best first
 * @param filters - facet values to constrain the pool by
 * @param sort - result order, relevance by default
 * @returns ordered catalog rows
 */
export async function searchCatalog(
  db: Kysely<Database>,
  ids: number[],
  filters: CatalogFilters | null = null,
  sort: CatalogSort = "relevance",
  enabledTypes: readonly string[] = MEDIA_TYPES,
): Promise<
  {
    internal_id: number;

    provider: string;
    type: string;
    title_romaji: string | null;
    title_english: string | null;
    title_native: string | null;
    cover_url: string | null;
    score: number | null;
    popularity: number | null;
    is_adult: number;
  }[]
> {
  let filtered = withCatalogFilters(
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
        "is_adult",
      ]),
    filters ?? {},
    enabledTypes,
  ).where("internal_id", "in", ids);

  if (sort === "relevance") {
    const rank = sql`case ${sql.join(
      ids.map((id, index) => sql`when internal_id = ${id} then ${index}`),
      sql` `,
    )} else ${ids.length} end`;

    filtered = filtered.orderBy(rank, "asc");
  } else {
    filtered = withCatalogOrder(filtered, sort);
  }

  return filtered.limit(SEARCH_POOL).execute();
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
      "popularity_rank",
      "score_rank",
      "score_raw",
      "is_adult",
    ])
    .where("internal_id", "=", internalId)
    .executeTakeFirst();

  if (media === undefined) {
    return null;
  }

  const [genres, tags, people, refs, malStats] = await Promise.all([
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
    db
      .selectFrom("media_mal_stats")
      .select([
        "media_mal_stats.score",
        "media_mal_stats.scored_by",
        "media_mal_stats.rank",
        "media_mal_stats.popularity",
        "media_mal_stats.members",
        "media_mal_stats.title_japanese",
      ])
      .where("media_mal_stats.error", "is", null)
      .where(
        "media_mal_stats.type",
        "=",
        media.type === "anime" ? "anime" : "manga",
      )
      .where(
        "media_mal_stats.mal_id",
        "in",
        db
          .selectFrom("media_ids")
          .select("external_id")
          .where("internal_id", "=", internalId)
          .where("provider", "=", "mal"),
      )
      .orderBy("media_mal_stats.score", "desc")
      .limit(1)
      .executeTakeFirst(),
  ]);

  const { score_raw, ...mediaRow } = media;
  const scoreMeta = parseScoreMeta(score_raw);

  return {
    media: {
      ...mediaRow,
      score_scale: scoreMeta.scale,
      score_votes: scoreMeta.votes,
    },
    genres: genres.map((row) => row.raw),
    tags,
    people,
    refs,
    mal_stats: malStats ?? null,
  };
}

type LibraryJoinedDB = Database & { l: LibraryTable; m: MediaTable };

/**
 * library ordering with a stable id tiebreaker, direction fixed per field
 *
 * sqlite puts nulls last in desc order so unmodified rows trail the
 * recently updated ones
 *
 * @param qb - the library select being built
 * @param sort - the requested order
 * @returns the ordered select
 */
function withLibraryOrder<R extends Record<string, unknown>>(
  qb: SelectQueryBuilder<LibraryJoinedDB, "l" | "m", R>,
  sort: LibrarySort,
): SelectQueryBuilder<LibraryJoinedDB, "l" | "m", R> {
  if (sort === "title") {
    return qb.orderBy("m.title_romaji", "asc").orderBy("l.internal_id", "asc");
  }

  if (sort === "score") {
    return qb.orderBy("l.score", "desc").orderBy("l.internal_id", "asc");
  }

  if (sort === "progress") {
    return qb.orderBy("l.progress", "desc").orderBy("l.internal_id", "asc");
  }

  return qb
    .orderBy("l.user_modified_at", "desc")
    .orderBy("l.internal_id", "asc");
}

const LIBRARY_SELECT = [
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
  "m.is_adult",
] as const;

/**
 * merged library view with per-source facts, optionally filtered by title
 *
 * the filter is a case-insensitive LIKE on all three title columns, sqlite
 * LIKE only folds ascii so kana titles match by exact substring
 *
 * @param db - open catalog database
 * @param query - optional title substring, null means unfiltered
 * @param sort - row order, recently updated by default
 * @param page - one-based page number for the clean rows
 * @param enabledTypes - media types to list, all types when omitted
 * @returns one page of clean rows plus the conflicts list
 */
export async function libraryList(
  db: Kysely<Database>,
  query: string | null = null,
  sort: LibrarySort = "updated",
  page: number = 1,
  enabledTypes: ReadonlySet<string> = new Set(MEDIA_TYPES),
): Promise<LibraryResult> {
  const pattern = query === null ? null : `%${query}%`;
  const offset = (page - 1) * PAGE_SIZE;

  const cleanBase = () =>
    db
      .selectFrom("library as l")
      .innerJoin("media as m", "m.internal_id", "l.internal_id")
      .select([...LIBRARY_SELECT])
      .where("l.needs_review", "=", 0)
      .where("m.type", "in", [...enabledTypes])
      .$if(pattern !== null, (qb) =>
        qb.where((eb) =>
          eb.or([
            eb("m.title_romaji", "like", pattern),
            eb("m.title_english", "like", pattern),
            eb("m.title_native", "like", pattern),
          ]),
        ),
      );

  const conflictBase = () =>
    db
      .selectFrom("library as l")
      .innerJoin("media as m", "m.internal_id", "l.internal_id")
      .select([...LIBRARY_SELECT])
      .where("l.needs_review", "=", 1)
      .where("m.type", "in", [...enabledTypes]);

  const [rows, total, conflictRows] = await Promise.all([
    withLibraryOrder(cleanBase(), sort)
      .offset(offset)
      .limit(PAGE_SIZE)
      .execute(),
    cleanBase()
      .select((eb) => eb.fn.countAll<number>().as("total"))
      .executeTakeFirstOrThrow(),
    withLibraryOrder(conflictBase(), sort).execute(),
  ]);

  const ids = [...rows, ...conflictRows].map((row) => row.internal_id);

  const sources = await (ids.length > 0
    ? db
        .selectFrom("library_sources")
        .selectAll()
        .where("internal_id", "in", ids)
        .execute()
    : Promise.resolve([]));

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

  const mapRow = (row: (typeof rows)[number]): LibraryRow => ({
    internal_id: row.internal_id,
    status: row.status,
    score: row.score,
    progress: row.progress,
    needs_review: row.needs_review,
    user_modified_at: row.user_modified_at,
    title: pickTitle(row),
    cover_url: row.cover_url,
    type: row.type,
    is_adult: row.is_adult,
    sources: byId.get(row.internal_id) ?? [],
  });

  return {
    rows: rows.map(mapRow),
    total: Number(total.total),
    conflicts: conflictRows.map(mapRow),
  };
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

  const parsed = rows.map((row) => {
    // sqlite returns the text column raw even though kysely types it parsed
    const raw = row.candidates;
    const candidates =
      typeof raw === "string" ? (JSON.parse(raw) as number[]) : (raw ?? []);

    return { ...row, candidates };
  });

  const candidateIds = [...new Set(parsed.flatMap((row) => row.candidates))];

  const media = await (candidateIds.length > 0
    ? db
        .selectFrom("media")
        .select([
          "internal_id",
          "title_romaji",
          "title_english",
          "title_native",
          "cover_url",
          "type",
          "score",
        ])
        .where("internal_id", "in", candidateIds)
        .execute()
    : Promise.resolve([]));

  const titles = new Map(
    media.map((row) => [row.internal_id, pickTitle(row) as string | null]),
  );
  const covers = new Map(media.map((row) => [row.internal_id, row.cover_url]));
  const types = new Map(media.map((row) => [row.internal_id, row.type]));
  const scores = new Map(media.map((row) => [row.internal_id, row.score]));

  return parsed.map((row) => ({
    ...row,
    candidates: row.candidates.map((id) => ({
      internal_id: id,
      title: titles.get(id) ?? null,
      cover_url: covers.get(id) ?? null,
      type: types.get(id) ?? null,
      score: scores.get(id) ?? null,
    })),
  }));
}
