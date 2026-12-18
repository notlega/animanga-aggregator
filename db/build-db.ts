import { existsSync } from "node:fs";
import { join } from "node:path";
import { hasCheckpoint } from "@crawl/libs/checkpoint";
import { readLines } from "@crawl/libs/jsonl";
import type { EnrichmentRecord } from "@crawl/providers/mal-enrich/types";
import { CliError, fail } from "@libs/cli";
import { loadConfig } from "@libs/config";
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
USAGE: build:db [--allow-partial] [--prune] [--help]
rebuilds data/animanga.db from the raw jsonl files in data/raw

  --allow-partial - allows building while a crawl is incomplete or a type is missing
  --prune         - deletes media rows whose provider entry is gone from the jsonls,
                    refuses to run together with --allow-partial or an incomplete crawl
  --help          - prints this help message

EXAMPLES:
  build:db
  build:db --allow-partial
  build:db --prune
`;

/** entries per ingest transaction, one commit and one fsync each */
const CHUNK = 5000;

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
 * upserts by mal id, last line wins, so reruns and resume duplicates stay
 * idempotent. the table survives rebuilds, media.score and score_rank are
 * never touched by these rows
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
      score: record.score,
      scored_by: record.scoredBy,
      rank: record.rank,
      popularity: record.popularity,
      members: record.members,
      title_japanese: record.titleJapanese,
      source: record.source,
      error: record.error,
    });

    if (rows.length === CHUNK) {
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
      oc.column("mal_id").doUpdateSet((eb) => ({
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
 * pairs every line of a jsonl file with its 0-based line number
 *
 * @param path - the file to read
 * @returns indexed lines
 */
async function* indexedLines(path: string): AsyncGenerator<[number, string]> {
  let index = 0;

  for await (const line of readLines(path)) {
    yield [index, line];
    index += 1;
  }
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
      where s.provider = media.provider and s.external_id = media.external_id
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
  if (process.argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const allowPartial = process.argv.includes("--allow-partial");
  const prune = process.argv.includes("--prune");

  if (prune && allowPartial) {
    fail(
      "--prune and --allow-partial are incompatible: a partial jsonl would prune live entries",
      helpMessage,
    );
  }

  const config = loadConfig();
  const taxonomy = await loadTaxonomy(join("data", "taxonomy.json"));
  const db = await openDb(join(config.dataDir, "animanga.db"));

  let partial = false;
  const stats: IngestStats = { entries: 0, unmappedTags: new Map() };
  const ctx: IngestContext = { db, taxonomy, stats, pruneSeen: prune };

  const sources = [
    ["anilist", "anime"],
    ["anilist", "manga"],
    ["mangabaka", "manga"],
  ] as const;

  if (prune) {
    await sql`create temp table build_seen (provider text not null, external_id text not null, primary key (provider, external_id))`.execute(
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

      if (await hasCheckpoint(rawPath)) {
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

    if (await hasCheckpoint(rawPath)) {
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
