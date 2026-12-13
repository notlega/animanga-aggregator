export const PROVIDERS = [
  "anilist",
  "mal",
  "anidb",
  "mangabaka",
  "comick",
] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export const ANIME_PROVIDERS = [
  PROVIDERS[0],
  PROVIDERS[1],
  PROVIDERS[2],
] as const;
export type AnimeProviderId = (typeof ANIME_PROVIDERS)[number];

export const MANGA_PROVIDERS = [
  PROVIDERS[0],
  PROVIDERS[1],
  PROVIDERS[3],
  PROVIDERS[4],
] as const;
export type MangaProviderId = (typeof MANGA_PROVIDERS)[number];

export const MEDIA_TYPES = ["anime", "manga"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

/** rows per catalog page, shared by the query layer and the web pager */
export const PAGE_SIZE = 50;
