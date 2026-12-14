import { existsSync } from "node:fs";
import { join } from "node:path";
import { hasCheckpoint } from "@crawl/libs/checkpoint";
import { readLines } from "@crawl/libs/jsonl";
import { CliError, fail } from "@libs/cli";
import { loadConfig } from "@libs/config";
import { loadTaxonomy } from "@libs/taxonomy";

import type { NormalisedEntry } from "../crawl/types";
import { openDb } from "./connection";
import { type IngestContext, type IngestStats, ingestEntry } from "./ingest";

const helpMessage = `
USAGE: build:db [--allow-partial] [--help]
rebuilds data/animanga.db from the raw jsonl files in data/raw

  --allow-partial - allows building while a crawl is incomplete or a type is missing
  --help          - prints this help message

EXAMPLES:
  build:db
  build:db --allow-partial
`;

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
  const config = loadConfig();
  const taxonomy = await loadTaxonomy(join("data", "taxonomy.json"));
  const db = await openDb(join(config.dataDir, "animanga.db"));

  let partial = false;
  const stats: IngestStats = { entries: 0, unmappedTags: new Map() };
  const ctx: IngestContext = { db, taxonomy, stats };

  for (const [provider, type] of [
    ["anilist", "anime"],
    ["anilist", "manga"],
    ["mangabaka", "manga"],
  ] as const) {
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

      await ingestEntry(entry, ctx);
      count += 1;
      stats.entries += 1;

      if (count % 5000 === 0) {
        console.info(`ingested ${provider}-${type}: ${count}`);
      }
    }

    console.info(`ingested ${provider}-${type}: ${count} entries`);
  }

  if (stats.entries === 0) {
    console.error("no jsonl files in data/raw, run pnpm crawl first");

    return 1;
  }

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
