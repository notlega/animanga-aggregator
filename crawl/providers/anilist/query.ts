import type { MediaType } from "../../types";

export const ANILIST_ENDPOINT = "https://graphql.anilist.co";

/** fields shared by both media types, verified live 2026-12 */
const MEDIA_FIELDS = `
    id idMal title { romaji english native }
    genres tags { name rank }
    studios(isMain: true) { nodes { name } }
    staff(perPage: 8, sort: FAVOURITES_DESC) { edges { role node { name { full } } } }
    averageScore popularity format status seasonYear startDate { year }`;

const MANGA_ONLY_FIELDS = `
    chapters volumes`;

/**
 * builds the page walk query for one media type
 *
 * loops on hasNextPage only since total and lastPage are degraded upstream.
 * staff capped at 8 by favourites, the people similarity actually needs.
 * studios restricted to isMain because that field has no perPage arg
 *
 * @param type - which media type the query targets
 * @returns the query string, ready to POST with page and perPage variables
 */
export function buildQuery(type: MediaType): { query: string } {
  const mediaType = type === "anime" ? "ANIME" : "MANGA";
  const extra = type === "anime" ? "" : MANGA_ONLY_FIELDS;

  return {
    query: `query ($page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    media(type: ${mediaType}) {${MEDIA_FIELDS}${extra}
      description(asHtml: false)}
  }
}`,
  };
}
