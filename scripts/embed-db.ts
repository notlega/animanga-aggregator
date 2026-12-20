import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";
import type { Kysely } from "kysely";
import { sql } from "kysely";

const helpMessage = `
USAGE: embed:db [--full] [--shard N] [--shards N] [--debug] [--help]
embeds the catalog into the media_embeddings table

  (none)      embeds works missing from the table
  --full      wipes the table and embeds every work
  --shard N   with --shards, embeds only the works whose internal id
              mod N shards equals this zero-based index
  --shards N  splits the pass into N slices so parallel runners each
              embed a disjoint set (default 1, no split)
  --debug     prints per-chunk and per-batch trace lines
  --help      prints this message

the table is empty after every rebuild from jsonl, so a rebuild needs a full
pass; delta mode picks up new works on a live database

one worker runs per two cores on a round-robin slice of the ids

EXAMPLES:
  pnpm embed:db
  pnpm embed:db --full
  pnpm embed:db --shard 1 --shards 4
  pnpm embed:db --shard 1 --shards 4 --debug
`;

interface WorkerData {
  dbPath: string;
  shard: number;
  ids: number[];
  debug: boolean;
}

interface WorkerMessage {
  done: number;
}

/**
 * collects the ids to embed, everything for full mode, the missing rows
 * otherwise, reduced to the shard slice when the pass is split
 *
 * @param db - open catalog database
 * @param full - wipe and re-embed every work
 * @param shard - zero-based index of this slice
 * @param shards - how many slices the pass is split into
 * @returns the ids in catalog order
 */
async function targetIds(
  db: Kysely<Database>,
  full: boolean,
  shard: number,
  shards: number,
): Promise<number[]> {
  if (full) {
    await db.deleteFrom("media_embeddings").execute();

    const rows = await db
      .selectFrom("media")
      .select("internal_id")
      .where(sql<boolean>`internal_id % ${shards} = ${shard}`)
      .orderBy("internal_id", "asc")
      .execute();

    return rows.map((row) => row.internal_id);
  }

  const rows = await sql<{ internal_id: number }>`
    select m.internal_id as internal_id
    from media m
    left join media_embeddings e on e.internal_id = m.internal_id
    where e.internal_id is null
      and m.internal_id % ${shards} = ${shard}
    order by m.internal_id asc
  `.execute(db);

  return rows.rows.map((row) => row.internal_id);
}

/**
 * prints the running progress, rate, eta, available memory and memory pressure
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
  const percent = Math.floor((done / total) * 100);

  const eta = etaMinutes === null ? "" : `, eta ${etaMinutes}m`;

  const mem = readFileSync("/proc/meminfo", "utf8");
  const available = Number(/MemAvailable:\s+(\d+)/.exec(mem)?.[1] ?? 0) / 1024;

  const psi = readFileSync("/proc/pressure/memory", "utf8").split("\n")[0];
  const psiSome = /avg10=(\d+\.\d+)/.exec(psi)?.[1] ?? null;

  const psiPart = psiSome === null ? "" : `, psi some ${psiSome}`;

  console.info(
    `embedded ${done}/${total} (${percent}% at ${rate.toFixed(0)}/s${eta}, mem avail ${available.toFixed(0)}mb${psiPart})`,
  );
}

/**
 * runs the embed pass, one worker thread per two cores
 *
 * @param argv - process.argv.slice(2)
 * @returns the process exit code
 */
async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    argv,
    options: {
      full: { type: "boolean" },
      debug: { type: "boolean", default: false },
      help: { type: "boolean" },
      shard: { type: "string" },
      shards: { type: "string" },
    },
  });

  if (values.help) {
    console.info(helpMessage);

    return 0;
  }

  const full = values.full === true;
  const debug = values.debug;
  const shard = values.shard === undefined ? 0 : Number(values.shard);
  const shards = values.shards === undefined ? 1 : Number(values.shards);

  if (!Number.isInteger(shard) || !Number.isInteger(shards) || shards < 1) {
    console.error("shard and shards must be integers with shards at least 1");

    return 1;
  }

  if (shard < 0 || shard >= shards) {
    console.error(`shard must be between 0 and ${shards - 1}`);

    return 1;
  }

  const config = loadConfig();
  const dbPath = path.resolve(`${config.dataDir}/animanga.db`);

  const collector = await openDb(`${config.dataDir}/animanga.db`);

  let ids: number[];

  try {
    ids = await targetIds(collector, full, shard, shards);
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

  const scope = shards > 1 ? `, shard ${shard}/${shards}` : "";

  console.info(
    `embedding ${ids.length} works with ${workerCount} workers (${full ? "full" : "delta"} mode${scope})`,
  );

  const workers = Array.from({ length: workerCount }, (_, lane) => {
    const laneIds = ids.filter((id) => id % workerCount === lane);

    if (debug) {
      console.debug(`worker ${lane} owns ${laneIds.length} ids`);
    }

    const worker = new Worker(workerFile, {
      workerData: {
        dbPath,
        shard: lane,
        ids: laneIds,
        debug,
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
