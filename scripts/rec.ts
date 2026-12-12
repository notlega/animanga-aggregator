import { openDb } from "@db/connection";
import { fail, runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";
import { similar } from "@recs/engine";

const helpMessage = `
USAGE: rec [internalId] [--help]
prints weighted recs for one catalog work

  internalId - internal id of the work, see the media table
  --help     - prints this help message

EXAMPLES:
  rec 42
`;

/**
 * prints weighted recs for one work to stdout
 *
 * @param argv - process.argv.slice(2)
 * @returns the process exit code
 */
async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const internalId = Number(argv[0]);

  if (!Number.isInteger(internalId) || internalId < 1) {
    fail("missing or invalid internalId", helpMessage);
  }

  const config = loadConfig();
  const db = await openDb(`${config.dataDir}/animanga.db`);

  try {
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
  } finally {
    await db.destroy();
  }

  return 0;
}

runCli(() => main(process.argv.slice(2)));
