export const PROVIDERS = [
  "anilist",
  "mal",
  "anidb",
  "mangabaka",
  "comick",
] as const;
export type ProviderId = (typeof PROVIDERS)[number];

/** providers with a crawl adapter registered in crawl/providers */
export const CRAWLABLE_PROVIDERS = ["anilist", "mal"] as const;
export type CrawlableProviderId = (typeof CRAWLABLE_PROVIDERS)[number];

export const MEDIA_TYPES = ["anime", "manga"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

/** orders the search pool, relevance preserves the minisearch rank */
export const CATALOG_SORTS = [
  "relevance",
  "popularity",
  "score",
  "year",
] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

export type BrowseSort = Exclude<CatalogSort, "relevance">;

export const BROWSE_SORTS = CATALOG_SORTS.filter(
  (sort): sort is BrowseSort => sort !== "relevance",
);

/** orders the library list, direction is fixed per field */
export const LIBRARY_SORTS = ["updated", "title", "score", "progress"] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

/** rows per catalog page, shared by the query layer and the web pager */
export const PAGE_SIZE = 50;
