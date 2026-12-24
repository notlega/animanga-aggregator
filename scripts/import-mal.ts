import { readFile } from "node:fs/promises";
import { openDb } from "@db/connection";
import { importEntries } from "@library/ingest";
import { getImportProvider } from "@library/providers";
import { fail, runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";
import { MEDIA_TYPES } from "@libs/consts";

const helpMessage = `
USAGE: import:mal [file.xml] [--help]
imports a MAL library export xml into the library and review queue

  file.xml - path to the unzipped MAL export xml, anime and manga blocks both work
  --help   - prints this help message

EXAMPLES:
  import:mal ~/Downloads/mangalist_0000000000_-_00000000.xml
`;

/**
 * imports one MAL export file into the catalog database
 *
 * @param argv - process.argv.slice(2)
 * @returns the process exit code
 */
async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const filePath = argv[0];

  if (!filePath) {
    fail("missing xml path", helpMessage);
  }

  let xml: string;

  try {
    xml = await readFile(filePath, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      fail(`${filePath} not found`, helpMessage);
    }

    throw error;
  }

  const config = loadConfig();
  const db = await openDb(`${config.dataDir}/animanga.db`);

  try {
    const catalog = await db
      .selectFrom("media")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .executeTakeFirstOrThrow();

    if (catalog.count === 0) {
      fail("catalog db empty - run pnpm build:db first", helpMessage);
    }

    const enabledTypes = new Set(MEDIA_TYPES.filter((type) => config[type]));
    const provider = getImportProvider("mal");
    const entries = provider.parse(xml, filePath);
    const stats = await importEntries(db, provider, entries, enabledTypes);

    console.info(
      `imported ${entries.length} entries: direct ${stats.direct}, ` +
        `fuzzy ${stats.fuzzy}, ambiguous ${stats.ambiguous}, ` +
        `unmatched ${stats.unmatched}, divergent ${stats.divergent}, ` +
        `skipped ${stats.skipped}`,
    );
  } finally {
    await db.destroy();
  }

  return 0;
}

runCli(() => main(process.argv.slice(2)));
