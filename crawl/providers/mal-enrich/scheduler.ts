import type { EnrichmentClient, EnrichmentRecord } from "./types";

/** records buffered before a sidecar append */
const BATCH = 1000;

/** lane cooldown after a transport failure, mal edge needs minutes not seconds */
const LANE_COOLDOWN_MS = 3 * 60_000;

/** consecutive transport failures before a lane pauses for LANE_PAUSE_MS */
const LANE_STRIKES = 5;

/** lane pause after repeated failures, the lane rejoins inside the same slot */
const LANE_PAUSE_MS = 60 * 60_000;

/** wall-clock gap between progress lines */
const PROGRESS_INTERVAL_MS = 60_000;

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

  /** consecutive failures before a lane pauses */
  laneStrikes?: number;

  /** lane pause after repeated failures, the lane rejoins inside the same slot */
  lanePauseMs?: number;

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

  /** permanent not_found records this run, counted done */
  notFound: number;

  /** soft-unavailable null returns this run, retried next slot */
  unavailable: number;
}

/**
 * runs the enrichment queue across all lanes
 *
 * one async loop per lane pulls from a shared cursor, first worker to take
 * an id owns it. 404s become permanent done-markers, transport failures cool
 * the lane down and leave the id pending for the next slot, laneStrikes
 * failures pause the lane for lanePauseMs and it rejoins within the run.
 * stops at the budget deadline or when the queue drains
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
    lanePauseMs = LANE_PAUSE_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
    log = (line) => console.info(line),
  } = options;

  const startedAt = now();
  const deadline = startedAt + budgetMs;
  const pending = [...targets];
  const batch: EnrichmentRecord[] = [];
  let cursor = 0;
  let fetched = 0;
  let lastProgress = 0;
  let notFound = 0;
  let unavailable = 0;

  const logProgress = (laneId: string): void => {
    const t = now();

    if (t - lastProgress < PROGRESS_INTERVAL_MS) {
      return;
    }

    lastProgress = t;

    const elapsed = (t - startedAt) / 1000;
    const rate = fetched / Math.max(elapsed, 1);
    const percent = Math.round((fetched / pending.length) * 100);

    log(
      `enriched ${fetched} of ${pending.length} (${percent}%), not_found ${notFound}, unavailable ${unavailable}, rate ${rate.toFixed(1)}/s, lane ${laneId}`,
    );
  };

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

        strikes = 0;

        if (record === null) {
          unavailable += 1;

          logProgress(client.id);

          continue;
        }

        batch.push(record);
        fetched += 1;

        if (record.error === "not_found") {
          notFound += 1;
        }

        if (batch.length >= BATCH) {
          await flush();
        }

        logProgress(client.id);
      } catch (error) {
        strikes += 1;
        log(
          `lane ${client.id} failed on ${target.malId}: ${error instanceof Error ? error.message : "unknown error"}`,
        );

        if (strikes >= laneStrikes) {
          const rejoinAt = new Date(now() + lanePauseMs).toISOString();

          log(
            `lane ${client.id} paused until ${rejoinAt} after ${strikes} strikes`,
          );

          await sleep(lanePauseMs);
          strikes = 0;

          continue;
        }

        await sleep(cooldownMs);
      }
    }
  };

  await Promise.all(clients.map((client) => runLane(client)));

  await flush();

  // remaining counts everything not done: unprocessed queue, transient
  // failures and soft-unavailable ids, all retried by the next slot
  return {
    fetched,
    remaining: pending.length - fetched,
    notFound,
    unavailable,
  };
}
