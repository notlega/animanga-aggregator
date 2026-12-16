import type { EnrichmentClient, EnrichmentRecord } from "./types";

/** records buffered before a sidecar append */
const BATCH = 1000;

/** lane cooldown after a transport failure, mal edge needs minutes not seconds */
const LANE_COOLDOWN_MS = 3 * 60_000;

/** consecutive transport failures before a lane retires for the run */
const LANE_STRIKES = 5;

export interface SchedulerTarget {
  /** mal id to fetch */
  malId: number;

  /** endpoint family the id belongs to */
  type: "anime" | "manga";
}

export interface SchedulerOptions {
  /** lanes to run in parallel, one loop each */
  clients: EnrichmentClient[];

  /** ids to fetch, already filtered against the done-set */
  targets: SchedulerTarget[];

  /** appends one batch to the sidecar */
  onBatch: (records: EnrichmentRecord[]) => Promise<void>;

  /** wall-clock budget in ms, Infinity for unlimited local runs */
  budgetMs: number;

  /** lane cooldown after a transport failure */
  cooldownMs?: number;

  /** consecutive failures before a lane retires */
  laneStrikes?: number;

  /** replaces timers so tests can advance a fake clock */
  sleep?: (ms: number) => Promise<void>;

  /** replaces Date.now for deterministic budgets */
  now?: () => number;

  /** progress line sink, defaults to console.info */
  log?: (line: string) => void;
}

export interface SchedulerResult {
  /** records fetched this run, failures included */
  fetched: number;

  /** ids left pending, transient failures and unprocessed queue */
  remaining: number;
}

/**
 * runs the enrichment queue across all lanes
 *
 * one async loop per lane pulls from a shared cursor, first worker to take
 * an id owns it. 404s become permanent done-markers, transport failures cool
 * the lane down and leave the id pending for the next slot. stops at the
 * budget deadline or when the queue drains
 *
 * @param options - lanes, targets, sidecar sink and budget
 * @returns counts for logging
 */
export async function runEnrichment(
  options: SchedulerOptions,
): Promise<SchedulerResult> {
  const {
    clients,
    targets,
    onBatch,
    budgetMs,
    cooldownMs = LANE_COOLDOWN_MS,
    laneStrikes = LANE_STRIKES,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
    log = (line) => console.info(line),
  } = options;

  const deadline = now() + budgetMs;
  const pending = [...targets];
  const batch: EnrichmentRecord[] = [];
  let cursor = 0;
  let fetched = 0;

  const flush = async () => {
    if (batch.length === 0) {
      return;
    }

    await onBatch(batch.splice(0, batch.length));
  };

  const takeNext = (): SchedulerTarget | undefined => {
    const target = pending[cursor];
    cursor += 1;

    return target;
  };

  const runLane = async (client: EnrichmentClient): Promise<void> => {
    let strikes = 0;

    for (;;) {
      const target = takeNext();

      if (target === undefined || now() >= deadline) {
        return;
      }

      try {
        const record = await client.fetchFull(target.malId, target.type);

        if (record !== null) {
          batch.push(record);
          fetched += 1;

          if (batch.length >= BATCH) {
            await flush();
          }
        }

        strikes = 0;
      } catch (error) {
        strikes += 1;
        log(
          `lane ${client.id} failed on ${target.malId}: ${error instanceof Error ? error.message : "unknown error"}`,
        );

        if (strikes >= laneStrikes) {
          log(`lane ${client.id} retired after ${strikes} strikes`);

          return;
        }

        await sleep(cooldownMs);
      }
    }
  };

  await Promise.all(clients.map((client) => runLane(client)));

  await flush();

  // remaining counts everything not done: unprocessed queue, transient
  // failures and soft-unavailable ids, all retried by the next slot
  return { fetched, remaining: pending.length - fetched };
}
