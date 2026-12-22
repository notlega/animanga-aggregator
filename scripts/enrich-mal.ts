import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { appendEntries, indexedLines } from "@crawl/libs/jsonl";
import { createEnrichmentClients } from "@crawl/providers/mal-enrich";
import { runEnrichment } from "@crawl/providers/mal-enrich/scheduler";
import type { EnrichmentRecord } from "@crawl/providers/mal-enrich/types";
import { openDb } from "@db/connection";
import type { Database as Db } from "@db/types";
import { fail, runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";
import type { Kysely } from "kysely";

const helpMessage = `
USAGE: enrich:mal [--budget <minutes>] [--help]
fetches mal stats for every work with a mal claim and no mal stats yet

  stats land in data/raw/mal-enrichment.jsonl, the sidecar doubles as the
  resume checkpoint, reruns skip id and type pairs already present
  --budget caps the run in wall-clock minutes, unlimited when omitted
  lanes: tenrai + jikan, both keyless

EXAMPLES:
  enrich:mal
  enrich:mal --budget 300
`;

/** minimum budget in minutes, smaller values defeat the cooldown retry path */
const MIN_BUDGET_MINUTES = 1;

/**
 * parses the --budget flag
 *
 * @returns the budget in ms, Infinity when unlimited
 * @throws {CliError} on a non-numeric or too-small budget
 */
function parseBudget(): number {
  const index = process.argv.indexOf("--budget");

  if (index === -1) {
    return Number.POSITIVE_INFINITY;
  }

  const raw = process.argv[index + 1];
  const minutes = Number(raw);

  if (
    raw === undefined ||
    !Number.isFinite(minutes) ||
    minutes < MIN_BUDGET_MINUTES
  ) {
    fail(
      `--budget needs a number of minutes >= ${MIN_BUDGET_MINUTES}`,
      helpMessage,
    );
  }

  return minutes * 60_000;
}

/**
 * loads the sidecar done-set
 *
 * every line counts as done, successes and permanent failures alike; the
 * key is the mal id and media type pair because the mal anime and manga id
 * spaces are separate namespaces sharing one number range
 *
 * @param path - the sidecar jsonl path
 * @returns the set of enriched mal id and type pairs
 */
export async function loadDoneSet(path: string): Promise<Set<string>> {
  const done = new Set<string>();

  if (!existsSync(path)) {
    return done;
  }

  for await (const [index, line] of indexedLines(path)) {
    if (line.trim().length === 0) {
      continue;
    }

    try {
      const record = JSON.parse(line) as EnrichmentRecord;

      done.add(`${record.malId}:${record.type}`);
    } catch {
      throw new Error(`${path} line ${index + 1}: unparseable sidecar line`);
    }
  }

  return done;
}

/**
 * collects the enrichment targets from the db
 *
 * one entry per mal id and media type, the type comes from the claiming
 * work, so both sides of a mal id namespace collision enrich separately; a
 * claim on a dead work row is skipped because its type is unknown
 *
 * @param db - open database handle
 * @returns the target list
 */
export async function loadTargets(db: Kysely<Db>) {
  const rows = await db
    .selectFrom("media_ids")
    .innerJoin("media", "media.internal_id", "media_ids.internal_id")
    .select(["media_ids.external_id", "media.type"])
    .where("media_ids.provider", "=", "mal")
    .execute();

  const targets = new Map<string, { malId: number; type: "anime" | "manga" }>();

  for (const row of rows) {
    const malId = Number(row.external_id);

    if (!Number.isInteger(malId)) {
      continue;
    }

    const type = row.type === "anime" ? "anime" : "manga";

    targets.set(`${malId}:${type}`, { malId, type });
  }

  return [...targets.values()];
}

async function main(): Promise<number> {
  if (process.argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const budgetMs = parseBudget();
  const config = loadConfig();
  const sidecarPath = join(config.dataDir, "raw", "mal-enrichment.jsonl");
  const donePath = join(config.dataDir, "raw", ".enrichment-complete");
  const db = await openDb(join(config.dataDir, "animanga.db"));

  const [done, targets] = await Promise.all([
    loadDoneSet(sidecarPath),
    loadTargets(db),
  ]);
  const pending = targets.filter(
    (target) => !done.has(`${target.malId}:${target.type}`),
  );

  if (pending.length === 0) {
    console.info("enrichment complete, nothing pending");

    await db.destroy();

    return 0;
  }

  console.info(
    `enrichment pending: ${pending.length} of ${targets.length} targets, budget ${Number.isFinite(budgetMs) ? `${Math.round(budgetMs / 60_000)} minutes` : "unlimited"}`,
  );

  const clients = createEnrichmentClients();

  await mkdir(dirname(sidecarPath), { recursive: true });

  const result = await runEnrichment({
    clients,
    targets: pending,
    onBatch: (records) => appendEntries(sidecarPath, records),
    budgetMs,
  });

  if (result.remaining === 0) {
    await writeFile(donePath, "", "utf-8");
  } else {
    console.info(
      `enrichment remaining: ${result.remaining}, next slot continues`,
    );
  }

  console.info(
    `enriched ${result.fetched} (not_found ${result.notFound}, unavailable ${result.unavailable}), remaining ${result.remaining}`,
  );

  await db.destroy();

  return 0;
}

// the cli entry must not run on import: tests import the scheduler and the
// script helpers directly
if (process.argv[1]?.endsWith("enrich-mal.ts")) {
  runCli(main);
}
