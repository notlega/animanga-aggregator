import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { hasCheckpoint } from "@crawl/libs/checkpoint";
import { indexedLines } from "@crawl/libs/jsonl";
import type { EnrichmentRecord } from "@crawl/providers/mal-enrich/types";
import { CliError, fail } from "@libs/cli";
import { loadConfig } from "@libs/config";
import {
  MEDIA_TYPES,
  type MediaType,
  PROVIDERS,
  type ProviderId,
} from "@libs/consts";
import { loadTaxonomy } from "@libs/taxonomy";
import type { Kysely } from "kysely";
import { sql } from "kysely";

import type { NormalisedEntry } from "../crawl/types";
import { openDb } from "./connection";
import {
  type IngestContext,
  type IngestStats,
  type PlannedEntry,
  planEntry,
  upsertMedia,
  writeFeatureRows,
} from "./ingest";
import type { Database as Db } from "./types";

const helpMessage = `
USAGE: build:db [--allow-partial] [--prune] [--exclude-providers list] [--types list] [--help]
rebuilds data/animanga.db from the raw jsonl files in data/raw

  --allow-partial     - allows building while a crawl is incomplete or a type is missing
  --prune             - deletes media rows whose provider entry is gone from the jsonls,
                        refuses to run together with --allow-partial or an incomplete crawl
  --exclude-providers - comma-separated providers to strip from the build, needs --prune
  --types             - comma-separated media types to build, default anime,manga,
                        needs --prune when narrowed
  --help              - prints this help message

EXAMPLES:
  build:db
  build:db --allow-partial
  build:db --prune
  build:db --prune --exclude-providers mangabaka
  build:db --prune --types manga
`;

/** entries per ingest transaction, one commit and one fsync each */
const CHUNK = 5000;

/**
 * entries per mal stats upsert statement
 *
 * 9 bound columns per row, sqlite caps one statement at 32768 variables,
 * so 3000 x 9 = 27000 fits where the 5000-row ingest chunk does not
 */
const MAL_STATS_CHUNK = 3000;

/** the raw provider-type partitions build-db ingests, in build order */
const RAW_SOURCES: [ProviderId, MediaType][] = [
  ["anilist", "anime"],
  ["anilist", "manga"],
  ["mangabaka", "manga"],
  ["mal", "anime"],
  ["mal", "manga"],
];

/**
 * derives the competition rank by score within provider and type
 *
 * rank() gives ties equal rank with gaps after, matching the
 * count-of-better-scores-plus-one convention; partitions keep providers
 * with different score scales from ranking against each other
 *
 * @param db - open catalog database
 */
export async function deriveScoreRanks(db: Kysely<Db>): Promise<void> {
  await sql`
    with ranked as (
      select internal_id, rank() over (
        partition by provider, type order by score desc
      ) as score_rank
      from media
      where score is not null
    )
    update media set score_rank = (
      select r.score_rank from ranked r where r.internal_id = media.internal_id
    )
    where score is not null
  `.execute(db);
}

/** one sidecar line shaped for the mal_stats upsert */
type MalStatsRow = {
  mal_id: string;
  type: "anime" | "manga";
  score: number | null;
  scored_by: number | null;
  rank: number | null;
  popularity: number | null;
  members: number | null;
  title_japanese: string | null;
  source: string;
  error: string | null;
};

/**
 * ingests the mal enrichment sidecar
 *
 * upserts by mal id and media type, last line wins, so reruns and resume
 * duplicates stay idempotent. the table survives rebuilds, media.score and
 * score_rank are never touched by these rows
 *
 * @param db - open database handle
 * @param path - the sidecar jsonl path
 * @returns the number of rows ingested
 */
export async function ingestMalStats(
  db: Kysely<Db>,
  path: string,
): Promise<number> {
  if (!existsSync(path)) {
    console.info("mal enrichment: no sidecar in data/raw");

    return 0;
  }

  let count = 0;
  let rows: MalStatsRow[] = [];

  for await (const [index, line] of indexedLines(path)) {
    if (line.trim().length === 0) {
      continue;
    }

    let record: EnrichmentRecord;

    try {
      record = JSON.parse(line) as EnrichmentRecord;
    } catch (error) {
      throw new Error(
        `${path} line ${index + 1}: ${error instanceof Error ? error.message : "unparseable json"}`,
      );
    }

    rows.push({
      mal_id: String(record.malId),
      type: record.type,
      score: record.score,
      scored_by: record.scoredBy,
      rank: record.rank,
      popularity: record.popularity,
      members: record.members,
      title_japanese: record.titleJapanese,
      source: record.source,
      error: record.error,
    });

    if (rows.length === MAL_STATS_CHUNK) {
      await upsertMalStats(db, rows);

      count += rows.length;
      rows = [];
    }
  }

  if (rows.length > 0) {
    await upsertMalStats(db, rows);

    count += rows.length;
  }

  console.info(`mal enrichment: ${count} rows`);

  return count;
}

async function upsertMalStats(
  db: Kysely<Db>,
  rows: MalStatsRow[],
): Promise<void> {
  await db
    .insertInto("media_mal_stats")
    .values(rows)
    .onConflict((oc) =>
      oc.columns(["mal_id", "type"]).doUpdateSet((eb) => ({
        score: eb.ref("excluded.score"),
        scored_by: eb.ref("excluded.scored_by"),
        rank: eb.ref("excluded.rank"),
        popularity: eb.ref("excluded.popularity"),
        members: eb.ref("excluded.members"),
        title_japanese: eb.ref("excluded.title_japanese"),
        source: eb.ref("excluded.source"),
        error: eb.ref("excluded.error"),
      })),
    )
    .execute();
}

/**
 * derives mal stats rows from the ingested catalog
 *
 * one row per mal media row, straight from the columns the crawl wrote.
 * runs after the sidecar ingest so the crawl wins collisions with the
 * fresher same-day numbers, and dead ids never appear because absent
 * jsonl ids produce no media row
 *
 * @param db - open catalog database
 * @returns the number of rows written
 */
export async function deriveMalStatsFromMedia(db: Kysely<Db>): Promise<number> {
  const result = await db.executeQuery(
    sql`
      insert into media_mal_stats (mal_id, type, score, scored_by, rank, popularity, members, title_japanese, source, error)
      select
        external_id,
        type,
        json_extract(score_raw, '$.value'),
        json_extract(score_raw, '$.votes'),
        json_extract(score_raw, '$.rank'),
        popularity_rank,
        popularity,
        title_native,
        'crawl',
        null
      from media
      where provider = 'mal'
      on conflict(mal_id, type) do update set
        score = excluded.score,
        scored_by = excluded.scored_by,
        rank = excluded.rank,
        popularity = excluded.popularity,
        members = excluded.members,
        title_japanese = excluded.title_japanese,
        source = excluded.source,
        error = excluded.error
    `.compile(db),
  );

  const count = Number(result.numAffectedRows ?? 0);

  console.info(`mal stats from crawl: ${count} rows`);

  return count;
}

/**
 * parses a comma-separated strip flag value against an allowed list
 *
 * @param raw - the raw flag value, undefined when the flag is absent
 * @param allowed - the values the flag accepts
 * @param flag - the flag name for error messages
 * @returns the parsed set, empty when the flag is absent
 * @throws {CliError} on unknown values, so a typo never strips silently
 */
export function parseStripValues<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  flag: string,
): Set<T> {
  if (raw === undefined) {
    return new Set();
  }

  const parsed = raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (parsed.length === 0) {
    fail(`${flag} needs at least one value`, helpMessage);
  }

  const allowedSet = new Set<string>(allowed);

  for (const value of parsed) {
    if (!allowedSet.has(value)) {
      fail(`${flag} got unknown value "${value}"`, helpMessage);
    }
  }

  return new Set(parsed as T[]);
}

/**
 * selects the source partitions that survive the strip flags
 *
 * excluded providers and disabled types drop out at the source list, so
 * their jsonls are never read and build_seen never records their rows,
 * which is what makes --prune delete their media rows
 *
 * @param excludedProviders - providers left out of the build
 * @param enabledTypes - media types to build
 * @returns the surviving provider-type tuples in build order
 */
export function selectSources(
  excludedProviders: ReadonlySet<string>,
  enabledTypes: ReadonlySet<string>,
): [ProviderId, MediaType][] {
  return RAW_SOURCES.filter(
    ([provider, type]) =>
      !excludedProviders.has(provider) && enabledTypes.has(type),
  );
}

/**
 * resolves the strip flags into excluded providers and enabled types
 *
 * an absent --types means every type, because parseStripValues returns an
 * empty set for an absent flag and selectSources reads an empty type set
 * as strip everything. the guard ties a narrowed build to --prune so
 * stripped rows never linger stale
 *
 * @param values - the picked cli flag values, undefined where absent
 * @param prune - whether --prune was passed
 * @returns the excluded providers and the media types to build
 * @throws {CliError} when the flags narrow the build without --prune
 */
export function resolveStripValues(
  values: {
    "exclude-providers"?: string;
    types?: string;
  },
  prune: boolean,
): { excludedProviders: Set<ProviderId>; enabledTypes: Set<MediaType> } {
  const excludedProviders = parseStripValues(
    values["exclude-providers"],
    PROVIDERS,
    "--exclude-providers",
  );

  const enabledTypes =
    values.types === undefined
      ? new Set(MEDIA_TYPES)
      : parseStripValues(values.types, MEDIA_TYPES, "--types");

  if (
    (excludedProviders.size > 0 || enabledTypes.size < MEDIA_TYPES.length) &&
    !prune
  ) {
    fail(
      "stripping providers or types needs --prune: stripped rows would stay stale without it",
      helpMessage,
    );
  }

  return { excludedProviders, enabledTypes };
}

/**
 * rebuilds one chunk of entries in a single transaction
 *
 * each entry's media upsert returns its internal id, then the whole chunk's
 * claims and features land in four bulk statements, one commit and one
 * fsync each
 *
 * @param chunk - the entries to ingest
 * @param ctx - the shared ingest context, its db handle replaced per chunk
 */
async function ingestChunk(
  chunk: NormalisedEntry[],
  ctx: IngestContext,
): Promise<void> {
  await ctx.db.transaction().execute(async (trx) => {
    const planned: { plan: PlannedEntry; internalId: number }[] = [];

    for (const entry of chunk) {
      const plan = planEntry(entry, ctx);
      const internalId = await upsertMedia(trx, plan.mediaRow);

      planned.push({ plan, internalId });
      ctx.stats.entries += 1;
    }

    await writeFeatureRows(trx, planned);

    if (ctx.pruneSeen === true && planned.length > 0) {
      await trx
        .insertInto("build_seen" as never)
        .values(
          planned.map(({ plan }) => ({
            provider: plan.mediaRow.provider,
            type: plan.mediaRow.type,
            external_id: plan.mediaRow.external_id,
          })),
        )
        .execute();
    }
  });
}

/**
 * deletes media rows whose provider entry is gone from the jsonls
 * rows referenced by user data are tombstoned instead: library rows and
 * resolved review queue entries keep their work row, the counts report
 * both. orphaned embeddings follow the pruned rows out
 *
 * @param db - open catalog database with a populated build_seen temp table
 * @returns deleted and tombstoned row counts
 */
export async function pruneUnseen(
  db: Kysely<Db>,
): Promise<{ pruned: number; tombstoned: number }> {
  const stale = sql`
    not exists (
      select 1 from build_seen s
      where s.provider = media.provider and s.type = media.type and s.external_id = media.external_id
    )
  `;

  const tombstone = sql`
    internal_id in (select internal_id from library)
    or internal_id in (
      select resolved_internal_id from review_queue where resolved_internal_id is not null
    )
  `;

  const tombstonedRow = await sql<{ n: number }>`
    select count(*) as n from media where ${stale} and (${tombstone})
  `.execute(db);

  const deleted = await db.executeQuery(
    sql`delete from media where ${stale} and not (${tombstone})`.compile(db),
  );

  await sql`delete from media_embeddings where internal_id not in (select internal_id from media)`.execute(
    db,
  );

  return {
    pruned: Number(deleted.numAffectedRows ?? 0),
    tombstoned: Number(tombstonedRow.rows[0]?.n ?? 0),
  };
}

/**
 * rebuilds data/animanga.db from data/raw jsonl files
 *
 * idempotent: upserts on (provider, external_id), feature rows rebuilt per
 * entry. refuses incomplete crawls unless --allow-partial, records
 * build_partial in meta. prints an unmapped tag frequency report for
 * taxonomy curation
 */
async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      "allow-partial": { type: "boolean", default: false },
      prune: { type: "boolean", default: false },
      "exclude-providers": { type: "string" },
      types: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help === true) {
    console.info(helpMessage);

    return 0;
  }

  const allowPartial = values["allow-partial"] === true;
  const prune = values.prune === true;

  if (prune && allowPartial) {
    fail(
      "--prune and --allow-partial are incompatible: a partial jsonl would prune live entries",
      helpMessage,
    );
  }

  const { excludedProviders, enabledTypes } = resolveStripValues(
    {
      "exclude-providers": values["exclude-providers"],
      types: values.types,
    },
    prune,
  );

  const config = loadConfig();
  const taxonomy = await loadTaxonomy(join("data", "taxonomy.json"));
  const db = await openDb(join(config.dataDir, "animanga.db"));

  let partial = false;
  const stats: IngestStats = { entries: 0, unmappedTags: new Map() };
  const ctx: IngestContext = { db, taxonomy, stats, pruneSeen: prune };

  const sources = selectSources(excludedProviders, enabledTypes);

  if (sources.length < RAW_SOURCES.length) {
    console.info(
      `strip: providers ${excludedProviders.size > 0 ? [...excludedProviders].join(", ") : "none"}, types ${[...enabledTypes].join(", ")}`,
    );
  }

  if (prune) {
    await sql`create temp table build_seen (provider text not null, type text not null, external_id text not null, primary key (provider, type, external_id))`.execute(
      db,
    );

    for (const [provider, type] of sources) {
      const rawPath = join(config.dataDir, "raw", `${provider}-${type}.jsonl`);

      if (!existsSync(rawPath)) {
        fail(
          `--prune needs every jsonl present, missing ${provider}-${type}`,
          helpMessage,
        );
      }

      const incomplete = await hasCheckpoint(rawPath);

      if (incomplete) {
        fail(
          `--prune needs a complete crawl, checkpoint left on ${provider}-${type}`,
          helpMessage,
        );
      }
    }
  }

  // features and claims are pure derivatives of the jsonl, rebuilt wholesale
  // so stale features never survive a provider being dropped from data/raw
  const featureTables = [
    "media_genres",
    "media_tags",
    "media_people",
    "media_ids",
  ] as const;

  for (const table of featureTables) {
    await db.deleteFrom(table).execute();
  }

  for (const [provider, type] of sources) {
    const rawPath = join(config.dataDir, "raw", `${provider}-${type}.jsonl`);

    if (!existsSync(rawPath)) {
      console.info(`skipped ${provider}-${type}: no jsonl in data/raw`);
      partial = true;

      continue;
    }

    const incomplete = await hasCheckpoint(rawPath);

    if (incomplete) {
      if (!allowPartial) {
        fail(
          `incomplete crawl: ${rawPath}.state.json exists - finish or resume the crawl, or pass --allow-partial`,
          helpMessage,
        );
      }

      partial = true;
    }

    let count = 0;

    let chunk: NormalisedEntry[] = [];

    for await (const [index, line] of indexedLines(rawPath)) {
      if (line.trim().length === 0) {
        continue;
      }

      let entry: NormalisedEntry;

      try {
        entry = JSON.parse(line) as NormalisedEntry;
      } catch (error) {
        throw new Error(
          `${rawPath} line ${index + 1}: ${error instanceof Error ? error.message : "unparseable json"}`,
        );
      }

      chunk.push(entry);

      if (chunk.length === CHUNK) {
        await ingestChunk(chunk, ctx);

        count += chunk.length;
        chunk = [];

        console.info(`ingested ${provider}-${type}: ${count}`);
      }
    }

    if (chunk.length > 0) {
      await ingestChunk(chunk, ctx);

      count += chunk.length;
      chunk = [];
    }

    console.info(`ingested ${provider}-${type}: ${count} entries`);
  }

  if (stats.entries === 0) {
    console.error("no jsonl files in data/raw, run pnpm crawl first");

    return 1;
  }

  if (prune) {
    const counts = await pruneUnseen(db);

    console.info(
      `pruned ${counts.pruned} stale rows, tombstoned ${counts.tombstoned}`,
    );

    await sql`drop table build_seen`.execute(db);
  }

  await ingestMalStats(db, join(config.dataDir, "raw", "mal-enrichment.jsonl"));

  await deriveMalStatsFromMedia(db);

  await deriveScoreRanks(db);

  await db
    .insertInto("meta")
    .values([
      { key: "build_finished_at", value: new Date().toISOString() },
      { key: "ingested_entries", value: String(stats.entries) },
      { key: "build_partial", value: partial ? "1" : "0" },
    ])
    .onConflict((oc) =>
      oc.doUpdateSet({ value: (eb) => eb.ref("excluded.value") }),
    )
    .execute();

  console.info(`unmapped tags: ${stats.unmappedTags.size} distinct`);

  for (const [tag, n] of [...stats.unmappedTags.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50)) {
    console.info(`  ${tag}: ${n}`);
  }

  await db.destroy();

  return 0;
}

// the cli entry must not run on import: tests and tooling import
// deriveScoreRanks from this module
if (process.argv[1]?.endsWith("build-db.ts")) {
  try {
    process.exit(await main());
  } catch (error) {
    if (error instanceof CliError) {
      console.error(error.message);

      process.exit(1);
    }

    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      console.error("raw jsonl not found, run pnpm crawl first");

      process.exit(1);
    }

    throw error;
  }
}
