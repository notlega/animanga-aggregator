import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { CrawlPair, PageAdapter, PartitionSpec } from "../types";
import { archiveOutput } from "./archive";
import {
  type CheckpointState,
  clearCheckpoint,
  hasCheckpoint,
  readCheckpoint,
  writeCheckpoint,
} from "./checkpoint";
import { appendEntries, repairTail } from "./jsonl";

/** anilist page depth cap is 5000 entries, 100 pages at perPage 50 */
const MAX_PAGES_PER_PARTITION = 100;

export interface CrawlOptions {
  /** --resume value, the exact outPath of the session being resumed */
  resumePath?: string;

  /** gzip a completed existing output instead of refusing to clobber it */
  archive?: boolean;

  /** root data dir, output lands in data/raw */
  dataDir: string;

  /** zero-based index of the partition slice this run walks */
  shard?: number;

  /** slice count the partition list divides into, shard must be below it */
  shards?: number;
}

export interface CrawlResult {
  totalEntries: number;
  pagesCrawled: number;
}

/**
 * output suffix for a sharded run, empty for whole-catalog runs
 *
 * @param options - the crawl options carrying shard and shards
 * @returns the shard suffix or an empty string
 */
function shardSuffix(options: CrawlOptions): string {
  const { shard, shards } = options;

  if (shards === undefined || shard === undefined) {
    return "";
  }

  return `-shard-${shard}`;
}

/**
 * slices the partition list into the contiguous band this shard walks
 *
 * chunking is contiguous, not round-robin, so a shard stays one neighbourhood
 * of the catalog and a resume recomputes the exact same slice
 *
 * @param specs - every partition the adapter provides
 * @param options - the crawl options carrying shard and shards
 * @returns the partitions this run walks
 */
function slicePartitions<T>(specs: T[], options: CrawlOptions): T[] {
  const { shard, shards } = options;

  if (shards === undefined || shard === undefined) {
    return specs;
  }

  const size = Math.ceil(specs.length / shards);

  return specs.slice(shard * size, (shard + 1) * size);
}

/**
 * partitioned page-walk runner for a single provider and type pair
 *
 * walks every partition from the adapter list, one at a time, appending to a
 * shared JSONL. checkpoints after every page with per-partition positions, so
 * a resume continues inside the exact partition it died in. fresh runs refuse
 * to clobber an existing JSONL unless archive is set, which requires a
 * completed run (no checkpoint left behind). shard and shards slice the
 * partition list for parallel runs, an empty slice still touches the output
 * so downstream completeness gates see its artifact
 *
 * @param pair - the provider and type pair to crawl
 * @param adapter - the provider page adapter from the registry
 * @param options - resume path, archive flag, data dir and optional shard slice
 * @returns totals for the CLI summary line
 * @throws {Error} on clobber attempts, checkpoint mismatches, partition overflow
 */
export async function crawl(
  pair: CrawlPair,
  adapter: PageAdapter,
  options: CrawlOptions,
): Promise<CrawlResult> {
  const { provider, type } = pair;

  if (adapter.provider !== provider) {
    throw new Error(
      `adapter mismatch: expected ${provider}, got ${adapter.provider}`,
    );
  }

  if ((options.shard === undefined) !== (options.shards === undefined)) {
    throw new Error("shard and shards must be passed together");
  }

  const outPath = `${options.dataDir}/raw/${provider}-${type}${shardSuffix(options)}.jsonl`;

  await mkdir(dirname(outPath), { recursive: true });

  if (await fileExists(outPath)) {
    if (options.resumePath === undefined) {
      if (options.archive === true) {
        if (await hasCheckpoint(outPath)) {
          throw new Error(
            `incomplete crawl at ${outPath} - resume it or delete it before archiving`,
          );
        }

        const archivePath = await archiveOutput(outPath, provider, type);

        console.info(`archived ${outPath} to ${archivePath}`);
      } else {
        throw new Error(
          `output exists: ${outPath} - pass --resume ${outPath}, --archive, or delete it first`,
        );
      }
    }

    if (options.resumePath !== undefined && options.resumePath !== outPath) {
      throw new Error(
        `--resume must point at ${outPath}, got ${options.resumePath}`,
      );
    }
  }

  const specs = adapter.partitions(type);

  if (specs.length === 0) {
    throw new Error(`adapter returned no partitions for ${type}`);
  }

  const slice = slicePartitions(specs, options);

  if (slice.length === 0) {
    await writeFile(outPath, "", "utf-8");
    await clearCheckpoint(outPath);

    console.info(
      `${provider}/${type} shard ${options.shard}: no partitions in range`,
    );

    return { totalEntries: 0, pagesCrawled: 0 };
  }

  const state = await restoreState(pair, outPath, slice, options);

  let cumulativeEntries = state.entryCount;
  let sessionEntries = 0;
  let pagesCrawled = 0;

  for (const partition of state.partitions) {
    if (partition.done) {
      continue;
    }

    const spec = slice.find((s) => s.key === partition.key);

    if (spec === undefined) {
      throw new Error(
        `checkpoint partition ${partition.key} missing from adapter list`,
      );
    }

    for (;;) {
      if (partition.nextPage > MAX_PAGES_PER_PARTITION) {
        throw new Error(
          `partition ${partition.key} exceeds ${MAX_PAGES_PER_PARTITION} pages (5000 entries) - needs finer subdivision`,
        );
      }

      const { entries, hasNextPage } = await adapter.fetchPage(
        spec,
        partition.nextPage,
        type,
      );

      await appendEntries(outPath, entries);
      cumulativeEntries += entries.length;
      sessionEntries += entries.length;
      pagesCrawled += 1;

      partition.done = !hasNextPage;

      await writeCheckpoint(outPath, {
        ...state,
        entryCount: cumulativeEntries,
      });

      console.info(
        `${provider}/${type} [${partition.key}] page ${partition.nextPage}: ${entries.length} entries`,
      );

      if (partition.done) {
        break;
      }

      partition.nextPage += 1;
    }
  }

  await clearCheckpoint(outPath);

  return { totalEntries: sessionEntries, pagesCrawled };
}

async function restoreState(
  pair: CrawlPair,
  outPath: string,
  specs: ReturnType<PageAdapter["partitions"]>,
  options: CrawlOptions,
): Promise<CheckpointState> {
  const fresh = (): CheckpointState => ({
    provider: pair.provider,
    type: pair.type,
    outPath,
    entryCount: 0,
    partitions: specs.map((spec) => ({
      key: spec.key,
      nextPage: 1,
      done: false,
    })),
  });

  if (options.resumePath === undefined) {
    return fresh();
  }

  const checkpoint = await readCheckpoint(outPath);

  if (checkpoint === null) {
    throw new Error(
      `no usable checkpoint for ${outPath} - delete the file for a fresh run`,
    );
  }

  if (checkpoint.provider !== pair.provider) {
    throw new Error(
      `checkpoint provider mismatch: ${checkpoint.provider} != ${pair.provider}`,
    );
  }

  if (checkpoint.type !== pair.type) {
    throw new Error(
      `checkpoint type mismatch: ${checkpoint.type} != ${pair.type}`,
    );
  }

  if (checkpoint.outPath !== outPath) {
    throw new Error(
      `checkpoint outPath mismatch: ${checkpoint.outPath} != ${outPath}`,
    );
  }

  const keys = checkpoint.partitions
    .map((partition) => partition.key)
    .join(",");

  if (keys !== specs.map((spec) => spec.key).join(",")) {
    throw new Error(
      `checkpoint partition layout changed - delete the file for a fresh run`,
    );
  }

  await repairTail(outPath);

  console.info(
    `resuming ${pair.provider}/${pair.type}, ${checkpoint.entryCount} entries present`,
  );

  return checkpoint;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);

    return true;
  } catch {
    return false;
  }
}
