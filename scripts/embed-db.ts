import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";
import type { Kysely } from "kysely";
import { sql } from "kysely";

const helpMessage = `
USAGE: embed:db [--full] [--help]
embeds the catalog into the media_embeddings table

  (none)   embeds works missing from the table
  --full   wipes the table and embeds every work
  --help   prints this message

the table is empty after every rebuild from jsonl, so a rebuild needs a full
pass; delta mode picks up new works on a live database

one worker runs per cpu core on a round-robin slice of the ids

EXAMPLES:
  pnpm embed:db
  pnpm embed:db --full
`;

interface WorkerData {
  dbPath: string;
  shard: number;
  ids: number[];
}

interface WorkerMessage {
  done: number;
}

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
 * prints the running rate and eta
 *
 * @param done - works embedded so far
 * @param total - works to embed
 * @param started - epoch ms of the pass start
 */
function reportProgress(done: number, total: number, started: number): void {
  const elapsed = (Date.now() - started) / 1000;
  const rate = done / elapsed;
  const remaining = total - done;
  const etaMinutes = rate > 0 ? Math.round(remaining / rate / 60) : null;

  const eta = etaMinutes === null ? "" : `, eta ${etaMinutes}m`;

  console.info(`embedded ${done}/${total} (${rate.toFixed(0)}/s${eta})`);
}

/**
 * runs the embed pass, one worker thread per cpu core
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
  const dbPath = path.resolve(`${config.dataDir}/animanga.db`);

  const collector = await openDb(`${config.dataDir}/animanga.db`);

  let ids: number[];

  try {
    ids = await targetIds(collector, full);
  } finally {
    await collector.destroy();
  }

  if (ids.length === 0) {
    console.info("nothing to embed");

    return 0;
  }

  const started = Date.now();
  let done = 0;

  const workerCount = Math.max(1, Math.floor(availableParallelism() / 2));
  const workerFile = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "embed-worker.ts",
  );

  console.info(
    `embedding ${ids.length} works with ${workerCount} workers (${full ? "full" : "delta"} mode)`,
  );

  const workers = Array.from({ length: workerCount }, (_, shard) => {
    const worker = new Worker(workerFile, {
      workerData: {
        dbPath,
        shard,
        ids: ids.filter((id) => id % workerCount === shard),
      } satisfies WorkerData,
    });

    worker.on("message", (message: WorkerMessage) => {
      done += message.done;

      reportProgress(done, ids.length, started);
    });

    return worker;
  });

  const results = await Promise.allSettled(
    workers.map(
      (worker) =>
        new Promise<void>((resolve, reject) => {
          worker.on("error", reject);
          worker.on("exit", (code) => {
            if (code !== 0) {
              reject(new Error(`worker exited with code ${code}`));
            } else {
              resolve();
            }
          });
        }),
    ),
  );

  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );

  if (failed) {
    for (const worker of workers) {
      await worker.terminate();
    }

    console.error(`embed pass failed: ${String(failed.reason)}`);

    return 1;
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(0);

  console.info(`embedded ${done} works in ${seconds}s`);

  return 0;
}

runCli(() => main(process.argv.slice(2)));
