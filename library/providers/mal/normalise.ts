import type { LibraryStatus } from "@db/types";

/**
 * mal status labels mapped to canonical library statuses
 */
const MAL_STATUS: Record<string, LibraryStatus> = {
  watching: "watching",
  reading: "reading",
  completed: "completed",
  "on-hold": "on_hold",
  dropped: "dropped",
  "plan to watch": "planning",
  "plan to read": "planning",
};

/**
 * maps a mal status label to the canonical library status
 *
 * @param raw - the raw my_status value
 * @returns the canonical status
 * @throws when the label is unknown, new labels mean a mapping gap
 */
export function normaliseStatus(raw: string | undefined): LibraryStatus {
  const key = (raw ?? "").trim().toLowerCase();
  const status = MAL_STATUS[key];

  if (!status) {
    throw new Error(`unknown mal status: "${raw}"`);
  }

  return status;
}

/**
 * parses a mal score, 0 and blank mean unrated
 *
 * @param raw - the raw my_score value
 * @returns the score 0-10, null when unrated
 * @throws when the value is neither blank nor a number
 */
export function normaliseScore(raw: string | undefined): number | null {
  const trimmed = (raw ?? "").trim();

  if (trimmed.length === 0) {
    return null;
  }

  const score = Number(trimmed);

  if (!Number.isFinite(score)) {
    throw new Error(`mal score is not a number: "${raw}"`);
  }

  return score === 0 ? null : score;
}

/**
 * parses a mal date, zeroed placeholders become null
 *
 * dates in the real export are iso (2024-09-09), stored raw, no consumer
 * parses them yet
 *
 * @param raw - the raw date value
 * @returns the raw date string, null when zeroed or blank
 */
export function normaliseDate(raw: string | undefined): string | null {
  const trimmed = (raw ?? "").trim();

  if (trimmed.length === 0 || /^0+(-0+)*$/.test(trimmed)) {
    return null;
  }

  return trimmed;
}

/**
 * parses a mal progress count, blank and junk become 0
 *
 * @param raw - the raw my_watched_episodes or my_read_chapters value
 * @returns a non-negative integer
 */
export function normaliseProgress(raw: string | undefined): number {
  const value = Number((raw ?? "").trim());

  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.floor(value));
}
