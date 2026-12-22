import type { EnrichmentRecord } from "./types";

/**
 * fields read off a jikan-edge /full payload
 *
 * jikan-edge serves camelCase, live-verified 2026-12-22
 */
export interface JikanEdgeFullPayload {
  score?: number | null;
  scoredBy?: number | null;
  rank?: number | null;
  popularity?: number | null;
  members?: number | null;
  titleJapanese?: string | null;
}

/**
 * maps a jikan-edge /full payload onto an enrichment record
 *
 * @param payload - the decoded `data` object of the response
 * @param malId - the id that was fetched
 * @param type - endpoint family the id was fetched as
 * @param source - lane id for the sidecar provenance field
 * @returns the enrichment record
 */
export function parseJikanEdgeFull(
  payload: JikanEdgeFullPayload,
  malId: number,
  type: "anime" | "manga",
  source: string,
): EnrichmentRecord {
  return {
    malId,
    type,
    score: payload.score ?? null,
    scoredBy: payload.scoredBy ?? null,
    rank: payload.rank ?? null,
    popularity: payload.popularity ?? null,
    members: payload.members ?? null,
    titleJapanese: payload.titleJapanese ?? null,
    source,
    error: null,
  };
}
