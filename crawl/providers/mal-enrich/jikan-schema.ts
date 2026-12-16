import type { EnrichmentRecord } from "./types";

/**
 * fields read off a jikan-v4 /full payload
 *
 * both tenrai and jikan speak this shape, tenrai live-verified 2026-12-15
 */
export interface JikanFullPayload {
  score?: number | null;
  scored_by?: number | null;
  rank?: number | null;
  popularity?: number | null;
  members?: number | null;
  title_japanese?: string | null;
}

/**
 * maps a jikan-v4 /full payload onto an enrichment record
 *
 * @param payload - the decoded `data` object of the response
 * @param malId - the id that was fetched
 * @param type - endpoint family the id was fetched as
 * @param source - lane id for the sidecar provenance field
 * @returns the enrichment record
 */
export function parseJikanFull(
  payload: JikanFullPayload,
  malId: number,
  type: "anime" | "manga",
  source: string,
): EnrichmentRecord {
  return {
    malId,
    type,
    score: payload.score ?? null,
    scoredBy: payload.scored_by ?? null,
    rank: payload.rank ?? null,
    popularity: payload.popularity ?? null,
    members: payload.members ?? null,
    titleJapanese: payload.title_japanese ?? null,
    source,
    error: null,
  };
}
