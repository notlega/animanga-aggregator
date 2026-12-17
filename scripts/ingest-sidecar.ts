import { ingestMalStats } from "@db/build-db";
import { openDb } from "@db/connection";
import { runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";

const helpMessage = `
USAGE: ingest:sidecar [path] [--help]
ingests the mal enrichment sidecar into the catalog db

  path     - sidecar jsonl, default data/raw/mal-enrichment.jsonl
  --help   - prints this message

upserts are last-wins and idempotent, the weekly release path runs this
instead of rebuilding so the embeddings table survives into the release
`;

/**
 * ingests the sidecar stats into the release database
 *
 * @param argv - process.argv.slice(2)
 * @returns the process exit code
 */
async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const path = argv[0] ?? "data/raw/mal-enrichment.jsonl";
  const config = loadConfig();
  const db = await openDb(`${config.dataDir}/animanga.db`);

  try {
    await ingestMalStats(db, path);

    console.info(`ingested ${path}`);
  } finally {
    await db.destroy();
  }

  return 0;
}

runCli(() => main(process.argv.slice(2)));
