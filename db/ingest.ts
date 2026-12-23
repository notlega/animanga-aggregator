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

/** taxonomy and stats, everything planning needs without a db handle */
export interface PlanContext {
  /** loaded taxonomy for label mapping */
  taxonomy: Taxonomy;

  /** running build stats */
  stats: IngestStats;
}

export interface IngestContext extends PlanContext {
  /** database handle */
  db: Kysely<Database>;

  /** record ingested ids into the build_seen temp table, only under --prune */
  pruneSeen?: boolean;
}

/** feature rows per bulk insert statement, inside the bound-variable cap */
const WRITE_CHUNK = 4000;

/** raw tag prefixes that describe production provenance, not aboutness */
const PROVENANCE_PATTERN = /^(Adapted to|Based on)\b/;

/** exact raw labels that carry provenance, compared lowercase */
const PROVENANCE_EXACT = new Set(["award-nominated work"]);

/** one entry's planned writes, internal ids unresolved until the media upsert */
export interface PlannedEntry {
  /** media row to upsert on (provider, external_id) */
  mediaRow: Insertable<MediaTable>;

  /** self claim plus every refs claim as provider and external id pairs */
  claimPairs: [string, string][];

  /** mapped genre rows */
  genreRows: { canonical_id: string; provider: string; raw: string }[];

  /** tag rows, canonical_id null where the taxonomy has no match */
  tagRows: {
    canonical_id: string | null;
    provider: string;
    raw: string;
    rank: number | null;
  }[];

  /** staff and studio rows */
  peopleRows: { person: string; role: string }[];
}

/**
 * appends provenance labels to a synopsis as a trailing sentence chain
 *
 * the raw jsonl synopsis stays untouched, so rebuilds recompute the tail on
 * the clean value and never stack. labels lowercase verbatim, provider
 * casing dropped at the sentence boundary
 *
 * @param synopsis - the provider synopsis, null when the provider sent none
 * @param tags - the entry's raw tag labels
 * @returns the synopsis with the provenance chain, or the input unchanged
 */
function synopsisWithProvenance(
  synopsis: string | null,
  tags: string[],
): string | null {
  const labels = tags.filter(
    (tag) =>
      PROVENANCE_PATTERN.test(tag) || PROVENANCE_EXACT.has(tag.toLowerCase()),
  );

  if (labels.length === 0) {
    return synopsis;
  }

  const clean = synopsis === null || synopsis === "" ? "" : synopsis.trimEnd();
  const prefix =
    clean === "" ? "" : `${clean}${/[.!?]$/.test(clean) ? "" : "."} `;

  return `${prefix}${labels.map((label) => label.toLowerCase()).join(". ")}.`;
}

/**
 * upserts the media row and returns its row id
 *
 * exported for the batched builder, which upserts per entry to resolve ids
 * then writes the chunk's feature rows in bulk
 *
 * @param db - the transaction or connection to write on
 * @param mediaRow - the row from a planned entry
 * @returns the internal row id
 */
export async function upsertMedia(
  db: Kysely<Database>,
  mediaRow: Insertable<MediaTable>,
): Promise<number> {
  const inserted = await db
    .insertInto("media")
    .values(mediaRow)
    .onConflict((oc) =>
      oc.columns(["provider", "type", "external_id"]).doUpdateSet({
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
 * plans one entry's writes without touching the database
 *
 * taxonomy mapping, adult derivation and unmapped-tag counting all happen
 * here so a batched builder can plan a whole chunk first and issue four
 * bulk inserts per chunk instead of five statements per entry
 *
 * @param entry - a normalised entry from any provider
 * @param ctx - taxonomy and running stats, no db handle needed
 * @returns the planned rows, internal ids unresolved
 */
export function planEntry(
  entry: NormalisedEntry,
  ctx: PlanContext,
): PlannedEntry {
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

  for (const { name, match } of tagMatches) {
    if (match === null) {
      ctx.stats.unmappedTags.set(
        name,
        (ctx.stats.unmappedTags.get(name) ?? 0) + 1,
      );
    }
  }

  return {
    mediaRow: {
      type: entry.type,
      provider: entry.provider,
      external_id: entry.externalId,
      title_romaji: entry.titles.romaji === "" ? null : entry.titles.romaji,
      title_english: entry.titles.english,
      title_native: entry.titles.native,
      synopsis: synopsisWithProvenance(
        entry.synopsis,
        entry.tags.map((tag) => tag.name),
      ),
      format: entry.format,
      status: entry.status,
      season_year: entry.seasonYear,
      start_year: entry.startYear,
      country_of_origin: entry.country,
      cover_url: entry.coverUrl,
      score: entry.score,
      score_raw:
        entry.scoreRaw === null ? null : JSON.stringify(entry.scoreRaw),
      popularity: entry.popularity,
      popularity_rank: entry.popularityRank,
      is_adult: isAdult ? 1 : 0,
      updated_at: new Date().toISOString(),
    },
    claimPairs: [
      [entry.provider, entry.externalId],
      ...Object.entries(entry.refs),
    ],
    genreRows: genreMatches.flatMap((genre) =>
      genre.match === null
        ? []
        : [
            {
              canonical_id: genre.match.id,
              provider: entry.provider,
              raw: genre.label,
            },
          ],
    ),
    tagRows: tagMatches.map((tag) => ({
      canonical_id: tag.match?.id ?? null,
      provider: entry.provider,
      raw: tag.name,
      rank: tag.rank,
    })),
    peopleRows: [
      ...entry.staff.map((person) => ({
        person: person.name,
        role: person.role,
      })),
      ...entry.studios.map((studio) => ({
        person: studio,
        role: "studio",
      })),
    ],
  };
}

/**
 * writes every planned feature row in bulk statements
 *
 * or-ignore keeps the rebuild-truncation insert-only contract: duplicate
 * rows across the chunk drop exactly like the per-entry path. statements
 * sub-chunk at WRITE_CHUNK rows so tag-heavy entries never cross the
 * sqlite bound-variable cap
 *
 * @param db - the transaction or connection to write on
 * @param planned - plans paired with the internal ids from their media upserts
 */
export async function writeFeatureRows(
  db: Kysely<Database>,
  planned: { plan: PlannedEntry; internalId: number }[],
): Promise<void> {
  const claims = planned.flatMap(({ plan, internalId }) =>
    plan.claimPairs.map(([provider, externalId]) => ({
      internal_id: internalId,
      provider,
      external_id: externalId,
    })),
  );

  const genres = planned.flatMap(({ plan, internalId }) =>
    plan.genreRows.map((row) => ({ ...row, internal_id: internalId })),
  );

  const tags = planned.flatMap(({ plan, internalId }) =>
    plan.tagRows.map((row) => ({ ...row, internal_id: internalId })),
  );

  const people = planned.flatMap(({ plan, internalId }) =>
    plan.peopleRows.map((row) => ({ ...row, internal_id: internalId })),
  );

  for (const [table, rows] of [
    ["media_ids", claims],
    ["media_genres", genres],
    ["media_tags", tags],
    ["media_people", people],
  ] as const) {
    for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
      await db
        .insertInto(table)
        .values(rows.slice(start, start + WRITE_CHUNK))
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  }
}

/**
 * ingests one normalised entry
 *
 * plans the entry, upserts the media row on (provider, type, external_id) and
 * writes its claims and feature rows. build-db uses the batched path
 * instead, planning a chunk and writing features in four bulk statements
 *
 * statements run inside a savepoint: standalone on an autocommit handle
 * sqlite treats release as commit, so the entry stays atomic; inside a
 * caller transaction the savepoint joins it and costs no extra fsync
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
    const plan = planEntry(entry, ctx);
    const internalId = await upsertMedia(ctx.db, plan.mediaRow);

    await writeFeatureRows(ctx.db, [{ plan, internalId }]);
    await sql`release savepoint ingest_entry`.execute(ctx.db);
  } catch (error) {
    await sql`rollback to savepoint ingest_entry`.execute(ctx.db);

    throw error;
  }
}
