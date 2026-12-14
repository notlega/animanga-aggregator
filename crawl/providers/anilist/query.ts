import type { MediaType } from "../../types";

export const ANILIST_ENDPOINT = "https://graphql.anilist.co";

/** fields shared by both media types, verified live 2026-12 */
const MEDIA_FIELDS = `
    id idMal title { romaji english native }
    genres tags { name rank }
    studios(isMain: true) { nodes { name } }
    staff(perPage: 8, sort: FAVOURITES_DESC) { edges { role node { name { full } } } }
    averageScore popularity format status seasonYear startDate { year } countryOfOrigin
    isAdult coverImage { extraLarge large }`;

const MANGA_ONLY_FIELDS = `
    chapters volumes`;

/**
 * builds the page walk query for one partition
 *
 * the partition filters (format, isAdult, seasonYear) keep every query under
 * the anilist 5000-entry page depth cap. loops on hasNextPage only since total
 * and lastPage are degraded upstream
 *
 * @param type - which media type the query targets
 * @param filters - graphql filter fragment from the partition spec
 * @returns the query string, ready to POST with page and perPage variables
 */
export function buildQuery(
  type: MediaType,
  filters: string,
): { query: string } {
  const mediaType = type === "anime" ? "ANIME" : "MANGA";
  const extra = type === "anime" ? "" : MANGA_ONLY_FIELDS;

  return {
    query: `query ($page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    media(type: ${mediaType}, ${filters}) {${MEDIA_FIELDS}${extra}
      description(asHtml: false)}
  }
}`,
  };
}
