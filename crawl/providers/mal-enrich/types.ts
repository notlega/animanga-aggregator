/**
 * one work's stats pulled from a mal-adjacent lane
 *
 * score is the provider mean on its own 0-10 scale, never blended into
 * media.score which carries provider-native scales
 */
export interface EnrichmentRecord {
  /** mal id the stats belong to */
  malId: number;

  /** endpoint family the id was fetched as */
  type: "anime" | "manga";

  /** provider mean on the mal 0-10 scale, null when unknown */
  score: number | null;

  /** user count behind the score */
  scoredBy: number | null;

  /** mal rank by score */
  rank: number | null;

  /** mal popularity rank */
  popularity: number | null;

  /** member count */
  members: number | null;

  /** native title */
  titleJapanese: string | null;

  /** lane id that produced the record */
  source: string;

  /** permanent-failure marker, "not_found" where the mal id is dead */
  error: string | null;
}

export interface EnrichmentClient {
  /** lane id used in the sidecar source field */
  id: string;

  /**
   * fetches one work's stats
   *
   * @param malId - the mal id to fetch
   * @param type - endpoint family the id belongs to
   * @returns the record, a not_found record for dead ids, or null when the
   *   lane is soft-unavailable and the id should be retried later
   * @throws {Error} on transport failures the scheduler should cool down
   */
  fetchFull(
    malId: number,
    type: "anime" | "manga",
  ): Promise<EnrichmentRecord | null>;
}

/**
 * builds the permanent-failure record for a dead mal id
 *
 * dead ids land in the sidecar as done so the completeness gate never
 * deadlocks retrying them
 *
 * @param malId - the dead id
 * @param type - endpoint family it was attempted as
 * @param source - lane id that observed the 404
 * @returns a record with the not_found error marker
 */
export function notFoundRecord(
  malId: number,
  type: "anime" | "manga",
  source: string,
): EnrichmentRecord {
  return {
    malId,
    type,
    score: null,
    scoredBy: null,
    rank: null,
    popularity: null,
    members: null,
    titleJapanese: null,
    source,
    error: "not_found",
  };
}
