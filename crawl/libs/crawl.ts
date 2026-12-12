import { access, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import type { CrawlPair, PageAdapter } from "../types";
import { clearCheckpoint, readCheckpoint, writeCheckpoint } from "./checkpoint";
import { appendEntries, repairTail } from "./jsonl";

export interface CrawlOptions {
  /** --resume value, the exact outPath of the session being resumed */
  resumePath?: string;

  /** root data dir, output lands in data/raw */
  dataDir: string;
}

export interface CrawlResult {
  totalEntries: number;
  pagesCrawled: number;
}

/**
 * page walk runner for a single provider and type pair
 *
 * fresh runs refuse to clobber an existing JSONL. resumes validate the
 * checkpoint against the pair and repair a partial trailing line before
 * appending. checkpoints after every page, cleared on completion
 *
 * @param pair - the provider and type pair to crawl
 * @param adapter - the provider page adapter from the registry
 * @param options - resume path and data dir
 * @returns totals for the CLI summary line
 * @throws {Error} on clobber attempts, checkpoint mismatches, adapter mismatch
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

  const outPath = `${options.dataDir}/raw/${provider}-${type}.jsonl`;

  await mkdir(dirname(outPath), { recursive: true });

  if (await fileExists(outPath)) {
    if (options.resumePath === undefined) {
      throw new Error(
        `output exists: ${outPath} - pass --resume ${outPath} or delete it first`,
      );
    }

    if (options.resumePath !== outPath) {
      throw new Error(
        `--resume must point at ${outPath}, got ${options.resumePath}`,
      );
    }
  }

  let nextPage = 1;

  if (options.resumePath !== undefined) {
    const checkpoint = await readCheckpoint(outPath);

    if (checkpoint === null) {
      throw new Error(
        `no usable checkpoint for ${outPath} - delete the file for a fresh run`,
      );
    }

    if (checkpoint.provider !== provider) {
      throw new Error(
        `checkpoint provider mismatch: ${checkpoint.provider} != ${provider}`,
      );
    }

    if (checkpoint.type !== type) {
      throw new Error(
        `checkpoint type mismatch: ${checkpoint.type} != ${type}`,
      );
    }

    if (checkpoint.outPath !== outPath) {
      throw new Error(
        `checkpoint outPath mismatch: ${checkpoint.outPath} != ${outPath}`,
      );
    }

    await repairTail(outPath);

    nextPage = checkpoint.nextPage;

    console.info(
      `resuming ${provider}/${type} at page ${nextPage}, ${checkpoint.entryCount} entries present`,
    );
  }

  let totalEntries = 0;
  let pagesCrawled = 0;

  for (;;) {
    const { entries, hasNextPage } = await adapter.fetchPage(nextPage, type);

    await appendEntries(outPath, entries);
    totalEntries += entries.length;
    pagesCrawled += 1;

    await writeCheckpoint(outPath, {
      provider,
      type,
      nextPage: nextPage + 1,
      outPath,
      entryCount: totalEntries,
    });

    console.info(
      `${provider}/${type} page ${nextPage}: ${entries.length} entries`,
    );

    if (!hasNextPage) {
      break;
    }

    nextPage += 1;
  }

  await clearCheckpoint(outPath);

  return { totalEntries, pagesCrawled };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);

    return true;
  } catch {
    return false;
  }
}
