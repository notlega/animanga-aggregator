import { parentPort, workerData } from "node:worker_threads";
import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { embedTexts } from "@recs/embed-model";
import { buildEmbedText, type EmbedWork } from "@recs/embed-text";
import { quantizeVector } from "@recs/embeddings";
import { loadFeatureMaps } from "@recs/features";
import type { FeatureBlocks } from "@recs/score";
import type { Kysely } from "kysely";

/** works per onnx batch, sliced from the sorted chunk */
const EMBED_BATCH = 256;

/** works per text + write cycle */
const CHUNK = 500;

interface WorkerData {
  dbPath: string;
  shard: number;
  ids: number[];
}

interface WorkerMessage {
  done: number;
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

const { dbPath, shard, ids } = workerData as WorkerData;

if (ids.length === 0) {
  process.exit(0);
}

const db = await openDb(dbPath);

let done = 0;
let modelReady = false;

try {
  for (let offset = 0; offset < ids.length; offset += CHUNK) {
    const chunk = ids.slice(offset, offset + CHUNK);
    const texts = await chunkTexts(db, chunk);

    const order = texts
      .map((_, index) => index)
      .sort((a, b) => texts[b].length - texts[a].length);

    try {
      for (let batch = 0; batch < order.length; batch += EMBED_BATCH) {
        const batchIndexes = order.slice(batch, batch + EMBED_BATCH);
        const batchTexts = batchIndexes.map((index) => texts[index]);

        const vectors = await embedTexts(batchTexts);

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

        done += batchIndexes.length;
      }
    } catch (error) {
      console.error(
        `worker ${shard} failed after ${done + 1} of ${ids.length} works`,
      );

      throw error;
    }

    parentPort?.postMessage({ done: chunk.length } satisfies WorkerMessage);
  }
} finally {
  await db.destroy();
}
