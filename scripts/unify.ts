import { openDb } from "@db/connection";
import { unify } from "@db/unify";
import { fail, runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";

const helpMessage = `
USAGE: unify [--apply] [--prune] [--help]
merges cross-provider duplicate works into one canonical row

  default  - dry-run, prints the plan
  --apply  - writes the remaps and feature merges
  --prune  - with --apply, also deletes the non-canonical rows

  rerun after every build:db, a rebuild re-splits the unified works

EXAMPLES:
  unify
  unify --apply
  unify --apply --prune
`;

/**
 * unifies the catalog over the media_ids crosswalk
 *
 * @param argv - process.argv.slice(2)
 * @returns the process exit code
 */
async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const apply = argv.includes("--apply");
  const prune = argv.includes("--prune");

  if (prune && !apply) {
    fail("--prune needs --apply", helpMessage);
  }

  const config = loadConfig();
  const db = await openDb(`${config.dataDir}/animanga.db`);

  try {
    const plan = await unify(db, { apply, prune });

    console.info(`components: ${plan.components.length}`);
    console.info(`library rows: ${plan.libraryRows}`);
    console.info(`library source rows: ${plan.sourceRows}`);
    console.info(`review queue rows: ${plan.queueRows}`);
    console.info(`embedding rows: ${plan.embeddingRows}`);
    console.info(`pruned: ${plan.pruned}`);

    if (!apply) {
      console.info("dry-run only, rerun with --apply to write");
    }
  } finally {
    await db.destroy();
  }

  return 0;
}

runCli(() => main(process.argv.slice(2)));
