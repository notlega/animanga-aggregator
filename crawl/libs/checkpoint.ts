import { access, readFile, rename, rm, writeFile } from "node:fs/promises";
import { MEDIA_TYPES, type MediaType } from "@libs/consts";

export interface PartitionState {
  /** partition key from the adapter spec list */
  key: string;

  /** next page to fetch within the partition */
  nextPage: number;

  /** partition fully walked */
  done: boolean;
}

export interface CheckpointState {
  /** owning provider */
  provider: string;

  /** crawled media type */
  type: MediaType;

  /** the JSONL this checkpoint governs, resume must match it exactly */
  outPath: string;

  /** entries appended so far, best effort, display only */
  entryCount: number;

  /** walk position of every partition, in adapter order */
  partitions: PartitionState[];
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

const isMediaType = (value: unknown): value is MediaType =>
  MEDIA_TYPES.some((t) => t === value);

const isPageNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1;

const isEntryCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

function isPartitionState(value: unknown): value is PartitionState {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const state = value as Partial<PartitionState>;

  return (
    isNonEmptyString(state.key) &&
    isPageNumber(state.nextPage) &&
    typeof state.done === "boolean"
  );
}

function isValidState(value: unknown): value is CheckpointState {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const state = value as Partial<CheckpointState>;

  return (
    isNonEmptyString(state.provider) &&
    isMediaType(state.type) &&
    isNonEmptyString(state.outPath) &&
    isEntryCount(state.entryCount) &&
    Array.isArray(state.partitions) &&
    state.partitions.every((partition) => isPartitionState(partition))
  );
}

/**
 * reads the checkpoint bound to outPath
 *
 * returns null on missing, corrupt or malformed files. the caller may start
 * fresh because the JSONL is append only and build-db dedupes by provider and
 * externalId
 *
 * @param outPath - the JSONL path whose sibling .state.json to read
 * @returns the stored state or null when no usable checkpoint exists
 */
export async function readCheckpoint(
  outPath: string,
): Promise<CheckpointState | null> {
  const raw = await readFile(`${outPath}.state.json`, "utf-8").catch(
    () => null,
  );

  if (raw === null) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!isValidState(parsed)) {
      console.error(`invalid checkpoint shape for ${outPath}`);

      return null;
    }

    return parsed;
  } catch (error) {
    console.error(
      `corrupt checkpoint for ${outPath}: ${error instanceof Error ? error.message : "unknown error"}`,
    );

    return null;
  }
}

/**
 * checks whether a checkpoint file exists for the output
 *
 * a completed crawl always leaves no checkpoint behind, so a present file
 * marks an incomplete run
 *
 * @param outPath - the JSONL path whose sibling .state.json to check
 * @returns true when a checkpoint file exists
 */
export async function hasCheckpoint(outPath: string): Promise<boolean> {
  try {
    await access(`${outPath}.state.json`);

    return true;
  } catch {
    return false;
  }
}

/**
 * writes the checkpoint atomically, tmp file plus rename, so a crash never
 * leaves a half written state file
 *
 * @param outPath - the JSONL path the state governs
 * @param state - full state including per-partition walk positions
 */
export async function writeCheckpoint(
  outPath: string,
  state: CheckpointState,
): Promise<void> {
  const statePath = `${outPath}.state.json`;
  const tmpPath = `${statePath}.tmp`;

  await writeFile(tmpPath, JSON.stringify(state), "utf-8");
  await rename(tmpPath, statePath);
}

/** removes the checkpoint, called once a crawl completes */
export async function clearCheckpoint(outPath: string): Promise<void> {
  await rm(`${outPath}.state.json`, { force: true });
}
