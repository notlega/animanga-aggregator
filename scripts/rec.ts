import { openDb } from "../db/connection";
import { similar } from "../recs/engine";
import { loadConfig } from "../src/config";

/**
 * prints weighted recs for one work to stdout
 *
 * usage: pnpm rec internalId
 */
async function main(): Promise<void> {
  const internalId = Number(process.argv[2]);

  if (!Number.isInteger(internalId)) {
    console.error("usage: pnpm rec internalId");

    process.exit(1);
  }

  const config = loadConfig();
  const db = await openDb(`${config.dataDir}/animanga.db`);

  const startedAt = Date.now();
  const results = await similar(db, internalId, {
    weights: config.weights,
    excludeFranchise: true,
    limit: 20,
  });
  const elapsed = Date.now() - startedAt;

  const source = await db
    .selectFrom("media")
    .select(["title_english", "title_romaji"])
    .where("internal_id", "=", internalId)
    .executeTakeFirst();

  console.info(
    `recs for ${source?.title_english ?? source?.title_romaji ?? internalId} (${elapsed}ms)`,
  );

  for (const rec of results) {
    console.info(
      `  ${rec.breakdown.total.toFixed(3)}  ${rec.title}  ` +
        `[g ${rec.breakdown.genres.toFixed(2)} t ${rec.breakdown.tags.toFixed(2)} ` +
        `s ${rec.breakdown.studios.toFixed(2)} st ${rec.breakdown.staff.toFixed(2)}]`,
    );
  }

  await db.destroy();
}

await main();
