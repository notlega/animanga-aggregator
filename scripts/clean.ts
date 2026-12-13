import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fail, runCli } from "@libs/cli";

const DIST_DIR = join(process.cwd(), "dist");

const helpMessage = `clean: remove the build output directory

deletes dist/, which holds both the server bundle (dist/server) and the web
build (dist/web). safe to run at any time, rebuild with pnpm build.

usage:
  pnpm clean          remove dist/
  pnpm clean --help   show this message`;

/**
 * removes the dist build output
 *
 * @throws {Error} when deletion fails
 */
function clean(): void {
  if (!existsSync(DIST_DIR)) {
    console.info("nothing to clean, dist does not exist");

    return;
  }

  rmSync(DIST_DIR, { recursive: true, force: true });

  console.info("removed dist/");
}

await runCli(async () => {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    console.info(helpMessage);

    return 0;
  }

  if (args.length > 0) {
    fail(`unexpected argument: ${args[0]}`, helpMessage);
  }

  clean();

  return 0;
});
