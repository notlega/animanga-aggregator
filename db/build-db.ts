import { createReadStream } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

import type { NormalisedEntry } from "../crawl/types";
import { loadConfig } from "../src/config";
import { loadTaxonomy } from "../src/taxonomy";
import { openDb } from "./connection";
import { type IngestContext, type IngestStats, ingestEntry } from "./ingest";

/**
 * yields every line of a text file with its 0-based line number
 *
 * @param path - the file to read
 * @returns indexed lines
 */
async function* linesWithIndex(path: string): AsyncGenerator<[number, string]> {
  const rl = createInterface({
    input: createReadStream(path, "utf-8"),
    crlfDelay: Infinity,
  });

  let index = 0;

  for await (const line of rl) {
    yield [index, line];
    index += 1;
  }
}

/**
 * rebuilds data/animanga.db from data/raw jsonl files
 *
 * idempotent: upserts on (provider, external_id), feature rows rebuilt per
 * entry. prints an unmapped tag frequency report for taxonomy curation
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const taxonomy = await loadTaxonomy(join("data", "taxonomy.json"));
  const db = await openDb(join(config.dataDir, "animanga.db"));

  const stats: IngestStats = { entries: 0, unmappedTags: new Map() };
  const ctx: IngestContext = { db, taxonomy, stats };

  for (const type of ["anime", "manga"] as const) {
    const rawPath = join(config.dataDir, "raw", `anilist-${type}.jsonl`);
    let count = 0;

    for await (const [index, line] of linesWithIndex(rawPath)) {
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
        console.info(`ingested ${type}: ${count}`);
      }
    }

    console.info(`ingested ${type}: ${count} entries`);
  }

  await db
    .insertInto("meta")
    .values([
      { key: "build_finished_at", value: new Date().toISOString() },
      { key: "ingested_entries", value: String(stats.entries) },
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
}

await main();
