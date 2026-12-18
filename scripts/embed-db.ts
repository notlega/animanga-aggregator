import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";
import { embedTexts } from "@recs/embed-model";
import { buildEmbedText, type EmbedWork } from "@recs/embed-text";
import { quantizeVector } from "@recs/embeddings";
import { loadFeatureMaps } from "@recs/features";
import type { FeatureBlocks } from "@recs/score";
import { type Kysely, sql } from "kysely";

/** works per onnx batch, runtime likes 32 to 128 */
const EMBED_BATCH = 256;

/** works per text + write cycle */
const CHUNK = 500;

const helpMessage = `
USAGE: embed:db [--full] [--help]
embeds the catalog into the media_embeddings table

  (none)   embeds works missing from the table
  --full   wipes the table and embeds every work
  --help   prints this message

the table is empty after every rebuild from jsonl, so a rebuild needs a full
pass; delta mode picks up new works on a live database

EXAMPLES:
  pnpm embed:db
  pnpm embed:db --full
`;

/**
 * collects the ids to embed, everything for full mode, the missing rows
 * otherwise
 *
 * @param db - open catalog database
 * @param full - wipe and re-embed every work
 * @returns the ids in catalog order
 */
async function targetIds(
  db: Kysely<Database>,
  full: boolean,
): Promise<number[]> {
  if (full) {
    await db.deleteFrom("media_embeddings").execute();

    const rows = await db
      .selectFrom("media")
      .select("internal_id")
      .orderBy("internal_id", "asc")
      .execute();

    return rows.map((row) => row.internal_id);
  }

  const rows = await sql<{ internal_id: number }>`
    select m.internal_id as internal_id
    from media m
    left join media_embeddings e on e.internal_id = m.internal_id
    where e.internal_id is null
    order by m.internal_id asc
  `.execute(db);

  return rows.rows.map((row) => row.internal_id);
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

/**
 * runs the embed pass
 *
 * @param argv - process.argv.slice(2)
 * @returns the process exit code
 */
async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const full = argv.includes("--full");
  const config = loadConfig();
  const db = await openDb(`${config.dataDir}/animanga.db`);

  try {
    const ids = await targetIds(db, full);

    if (ids.length === 0) {
      console.info("nothing to embed");

      return 0;
    }

    const started = Date.now();
    let done = 0;
    let modelReady = false;

    console.info(
      `embedding ${ids.length} works (${full ? "full" : "delta"} mode)`,
    );

    for (let offset = 0; offset < ids.length; offset += CHUNK) {
      const chunk = ids.slice(offset, offset + CHUNK);
      const texts = await chunkTexts(db, chunk);

      try {
        for (let batch = 0; batch < chunk.length; batch += EMBED_BATCH) {
          const batchIds = chunk.slice(batch, batch + EMBED_BATCH);
          const batchTexts = texts.slice(batch, batch + EMBED_BATCH);

          const vectors = await embedTexts(batchTexts);

          if (!modelReady) {
            modelReady = true;

            const seconds = ((Date.now() - started) / 1000).toFixed(0);

            console.info(`model ready in ${seconds}s`);
          }

          await db
            .insertInto("media_embeddings")
            .values(
              vectors.map((vector, index) => ({
                internal_id: batchIds[index],
                vector: quantizeVector(vector),
              })),
            )
            .execute();

          done += batchIds.length;
        }
      } catch (error) {
        console.error(`failed at work ${done + 1} of ${ids.length}`);

        throw error;
      }

      const elapsed = (Date.now() - started) / 1000;
      const rate = done / elapsed;
      const remaining = ids.length - done;
      const etaMinutes = rate > 0 ? Math.round(remaining / rate / 60) : null;

      const eta = etaMinutes === null ? "" : `, eta ${etaMinutes}m`;

      console.info(
        `embedded ${done}/${ids.length} (${rate.toFixed(0)}/s${eta})`,
      );
    }

    const seconds = ((Date.now() - started) / 1000).toFixed(0);

    console.info(`embedded ${ids.length} works in ${seconds}s`);

    return 0;
  } finally {
    await db.destroy();
  }
}

runCli(() => main(process.argv.slice(2)));
