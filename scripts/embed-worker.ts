import { parentPort, workerData } from "node:worker_threads";
import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { embedTexts, recycleEmbedder, tokenCounts } from "@recs/embed-model";
import { buildEmbedText, type EmbedWork } from "@recs/embed-text";
import { quantizeVector } from "@recs/embeddings";
import { loadFeatureMaps } from "@recs/features";
import type { FeatureBlocks } from "@recs/score";
import type { Kysely } from "kysely";

/** tokens per onnx batch, real counts, the peak arena cost lands near 3gb per session */
const BATCH_TOKENS = 16384;

/** cap on rows times max batch tokens squared, the quadratic attention buffer cost, probe-verified kill zone starts near 19m elements */
const ATTENTION_ELEMS = 8388608;

/** model context window, the longest a single text can cost */
const MAX_TOKENS = 512;

/** works per text + write cycle */
const CHUNK = 500;

/** chunks between session recycles, the ort arena never returns per-shape blocks */
const RECYCLE_CHUNKS = 5;

interface WorkerData {
  dbPath: string;
  shard: number;
  ids: number[];
  debug: boolean;
}

interface WorkerMessage {
  done: number;
}

const { dbPath, shard, ids, debug } = workerData as WorkerData;

/**
 * prints a deep trace line when the pass runs with --debug
 *
 * @param message - the trace line
 */
function trace(message: string): void {
  if (debug) {
    console.debug(message);
  }
}

/**
 * splits the cost-sorted order into batches that stay inside the token
 * budget, so short texts batch big and long texts batch small
 *
 * @param order - chunk indexes sorted by token cost, longest first
 * @param costs - one real token count per chunk id
 * @returns batches of indexes, every batch inside the token budget and the attention shape budget
 */
function batchByTokens(order: number[], costs: number[]): number[][] {
  const batches: number[][] = [];

  let batch: number[] = [];
  let tokens = 0;

  for (const index of order) {
    const cost = Math.min(MAX_TOKENS, costs[index]);
    const maxCost =
      batch.length > 0 ? Math.min(MAX_TOKENS, costs[batch[0]]) : cost;

    if (
      batch.length > 0 &&
      (tokens + cost > BATCH_TOKENS ||
        (batch.length + 1) * maxCost * maxCost > ATTENTION_ELEMS)
    ) {
      batches.push(batch);

      batch = [];
      tokens = 0;
    }

    batch.push(index);
    tokens += cost;
  }

  if (batch.length > 0) {
    batches.push(batch);
  }

  return batches;
}

/**
 * builds the embed texts for one chunk of ids
 *
 * @param db - open catalog database
 * @param ids - the chunk ids
 * @returns one text per id, same order
 */
async function chunkTexts(
  db: Kysely<Database>,
  ids: number[],
): Promise<string[]> {
  const rows = await db
    .selectFrom("media")
    .select([
      "internal_id",
      "title_romaji",
      "title_english",
      "title_native",
      "synopsis",
    ])
    .where("internal_id", "in", ids)
    .execute();

  const maps = await loadFeatureMaps(db, ids);
  const byId = new Map(rows.map((row) => [row.internal_id, row]));

  return ids.map((id) => {
    const row = byId.get(id);
    const blocks: FeatureBlocks = maps.get(id) ?? {
      genres: new Set<string>(),
      tags: new Map<string, number | null>(),
      studios: new Set<string>(),
      staff: new Set<string>(),
    };

    const work: EmbedWork = {
      titleRomaji: row?.title_romaji ?? null,
      titleEnglish: row?.title_english ?? null,
      titleNative: row?.title_native ?? null,
      synopsis: row?.synopsis ?? null,
      genres: [...blocks.genres],
      tags: [...blocks.tags].map(([tagId, rank]) => ({ id: tagId, rank })),
    };

    return buildEmbedText(work);
  });
}

if (ids.length === 0) {
  process.exit(0);
}

const db = await openDb(dbPath);

let done = 0;
let modelReady = false;

try {
  for (let offset = 0; offset < ids.length; offset += CHUNK) {
    const chunk = ids.slice(offset, offset + CHUNK);
    const chunkIndex = Math.floor(offset / CHUNK) + 1;
    const chunkCount = Math.ceil(ids.length / CHUNK);

    const fetchStart = performance.now();
    const texts = await chunkTexts(db, chunk);
    const tokenizeStart = performance.now();
    const costs = await tokenCounts(texts);
    const embedStart = performance.now();

    const order = texts
      .map((_, index) => index)
      .sort((a, b) => costs[b] - costs[a]);

    const batches = batchByTokens(order, costs);
    let embedMs = 0;
    let insertMs = 0;

    try {
      for (const [batchNumber, batchIndexes] of batches.entries()) {
        const batchTexts = batchIndexes.map((index) => texts[index]);
        const batchTokens = batchIndexes.reduce(
          (sum, index) => sum + Math.min(MAX_TOKENS, costs[index]),
          0,
        );

        const batchStart = performance.now();
        const vectors = await embedTexts(batchTexts);
        const insertStart = performance.now();

        if (!modelReady) {
          modelReady = true;

          console.info(`worker ${shard} model ready`);
        }

        await db
          .insertInto("media_embeddings")
          .values(
            vectors.map((vector, position) => ({
              internal_id: chunk[batchIndexes[position]],
              vector: quantizeVector(vector),
            })),
          )
          .execute();

        const batchEnd = performance.now();

        embedMs += insertStart - batchStart;
        insertMs += batchEnd - insertStart;

        trace(
          `worker ${shard} chunk ${chunkIndex}/${chunkCount} batch ${batchNumber + 1}/${batches.length} ` +
            `rows ${batchIndexes.length} tokens ${batchTokens} embed ${(insertStart - batchStart).toFixed(0)}ms ` +
            `insert ${(batchEnd - insertStart).toFixed(0)}ms`,
        );

        done += batchIndexes.length;
      }
    } catch (error) {
      console.error(
        `worker ${shard} failed after ${done + 1} of ${ids.length} works`,
      );

      throw error;
    }

    const end = performance.now();

    trace(
      `worker ${shard} chunk ${chunkIndex}/${chunkCount} done ` +
        `fetch ${(tokenizeStart - fetchStart).toFixed(0)}ms tokenize ${(embedStart - tokenizeStart).toFixed(0)}ms ` +
        `embed ${embedMs.toFixed(0)}ms insert ${insertMs.toFixed(0)}ms total ${(end - fetchStart).toFixed(0)}ms`,
    );

    parentPort?.postMessage({ done: chunk.length } satisfies WorkerMessage);

    if (
      (offset / CHUNK + 1) % RECYCLE_CHUNKS === 0 &&
      offset + CHUNK < ids.length
    ) {
      const recycleStart = performance.now();

      await recycleEmbedder();

      console.info(
        `worker ${shard} session recycled in ${((performance.now() - recycleStart) / 1000).toFixed(1)}s`,
      );
    }
  }
} finally {
  await db.destroy();
}
