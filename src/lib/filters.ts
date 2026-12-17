import {
  BROWSE_SORTS as BROWSE_SORT_VALUES,
  CATALOG_SORTS,
  LIBRARY_SORTS,
  type LibrarySort,
  MEDIA_TYPES,
} from "@libs/consts";
import { z } from "zod";

/**
 * facet and sort literals for the web bundle
 *
 * redeclared here instead of imported from @server/queries because that
 * module runtime-imports kysely and kysely must never reach the web bundle
 */

export interface FacetOption {
  /** value as stored in the database */
  value: string;
  /** display label */
  label: string;
}

/** catalog types, derived from the shared media types */
export const TYPES: FacetOption[] = MEDIA_TYPES.map((value) => ({
  value,
  label: value,
}));

/** formats anilist stores for anime, casing follows titleCaseEnum */
export const ANIME_FORMATS: FacetOption[] = [
  { value: "Tv", label: "tv" },
  { value: "Tv Short", label: "tv short" },
  { value: "Movie", label: "movie" },
  { value: "Ova", label: "ova" },
  { value: "Ona", label: "ona" },
  { value: "Special", label: "special" },
  { value: "Music", label: "music" },
];

/** formats anilist and mangabaka store for manga */
export const MANGA_FORMATS: FacetOption[] = [
  { value: "Manga", label: "manga" },
  { value: "Novel", label: "novel" },
  { value: "One Shot", label: "one shot" },
  { value: "Manhwa", label: "manhwa" },
  { value: "Manhua", label: "manhua" },
  { value: "Oel", label: "oel" },
  { value: "Other", label: "other" },
];

/** statuses titleCaseEnum canonicalises */
export const STATUSES: FacetOption[] = [
  { value: "Finished", label: "finished" },
  { value: "Releasing", label: "releasing" },
  { value: "Not Yet Released", label: "not yet released" },
  { value: "Cancelled", label: "cancelled" },
  { value: "Hiatus", label: "hiatus" },
];

/** anilist country codes */
export const COUNTRIES: FacetOption[] = [
  { value: "JP", label: "japan" },
  { value: "KR", label: "south korea" },
  { value: "CN", label: "china" },
  { value: "TW", label: "taiwan" },
];

/** search orders, derived from the shared catalog sorts */
export const SEARCH_SORTS: FacetOption[] = CATALOG_SORTS.map((value) => ({
  value,
  label: value,
}));

/** browse orders, relevance is meaningless without a query */
export const BROWSE_SORT_OPTIONS: FacetOption[] = BROWSE_SORT_VALUES.map(
  (value) => ({ value, label: value }),
);

const LIBRARY_SORT_LABELS: Record<LibrarySort, string> = {
  updated: "recently updated",
  title: "title",
  score: "score",
  progress: "progress",
};

/** library orders, derived from the shared library sorts */
export const LIBRARY_SORT_OPTIONS: FacetOption[] = LIBRARY_SORTS.map(
  (value) => ({ value, label: LIBRARY_SORT_LABELS[value] }),
);

/** minimum score floors offered as one-select steps */
export const SCORE_FLOORS: FacetOption[] = [
  { value: "40", label: "40" },
  { value: "50", label: "50" },
  { value: "60", label: "60" },
  { value: "70", label: "70" },
  { value: "80", label: "80" },
  { value: "90", label: "90" },
];

/**
 * splits one comma-joined genre param into its ids
 *
 * genre picks ride the url as `genre=Action,Fantasy` because canonical ids
 * never contain commas and single-string params survive every tanstack
 * serializer; an old deep link with one bare id still parses
 *
 * @param raw - the joined param value, undefined means no picks
 * @returns the ids, empty when unset
 */
function splitGenre(raw: string | undefined) {
  return raw === undefined || raw === "" ? [] : raw.split(",");
}

/**
 * joins one genre id list back into a param value
 *
 * @param ids - the picked ids
 * @returns the joined value, undefined when nothing remains
 */
function joinGenre(ids: string[]) {
  return ids.length === 0 ? undefined : ids.join(",");
}

/**
 * url search params shared by the search and browse routes, every facet
 * falls back to undefined so a bad url degrades instead of erroring
 */
export const catalogSearchSchema = z.object({
  type: z.enum(["anime", "manga"]).optional().catch(undefined),
  format: z.string().max(30).optional().catch(undefined),
  status: z.string().max(30).optional().catch(undefined),
  country: z.string().length(2).optional().catch(undefined),
  genre: z.string().max(600).optional().catch(undefined),
  genreNot: z.string().max(600).optional().catch(undefined),
  genreMode: z.enum(["any", "all"]).optional().catch(undefined),
  yearFrom: z.coerce
    .number()
    .int()
    .min(1917)
    .max(2100)
    .optional()
    .catch(undefined),
  yearTo: z.coerce
    .number()
    .int()
    .min(1917)
    .max(2100)
    .optional()
    .catch(undefined),
  minScore: z.coerce.number().int().min(0).max(100).optional().catch(undefined),
  nsfw: z.enum(["true"]).optional().catch(undefined),
  sort: z.enum(CATALOG_SORTS).optional().catch(undefined),
});

export type CatalogSearchParams = z.infer<typeof catalogSearchSchema>;

/**
 * facet keys in chip display order
 *
 * genreMode rides the list so change handlers can type it, but the chip
 * builder skips it because the mode stays visible inside the genre picker
 */
export const FILTER_KEYS = [
  "type",
  "format",
  "status",
  "country",
  "genre",
  "genreNot",
  "genreMode",
  "yearFrom",
  "yearTo",
  "minScore",
  "nsfw",
] as const;

export type FilterKey = (typeof FILTER_KEYS)[number];

/**
 * extracts the filter facet values from url search params
 *
 * @param params - the parsed url search params
 * @returns the facet values, genre picks as id arrays
 */
export function toFilters(params: CatalogSearchParams) {
  return {
    type: params.type,
    format: params.format,
    status: params.status,
    country: params.country?.toUpperCase(),
    genres: splitGenre(params.genre),
    genresNot: splitGenre(params.genreNot),
    genreMode: params.genreMode ?? "any",
    yearFrom: params.yearFrom,
    yearTo: params.yearTo,
    minScore: params.minScore,
    nsfw: params.nsfw === "true",
  };
}

/**
 * extracts the rec facet values the media procedure expects
 *
 * the prefetch and the component must build the identical input object, so
 * both call this instead of assembling their own
 *
 * @param params - the parsed url search params
 * @returns the facet values, genre arrays left undefined when empty
 */
export function recsFilters(params: CatalogSearchParams) {
  return {
    format: params.format,
    status: params.status,
    country: params.country?.toUpperCase(),
    genres: params.genre === undefined ? undefined : splitGenre(params.genre),
    genresNot:
      params.genreNot === undefined ? undefined : splitGenre(params.genreNot),
    genreMode: params.genreMode,
    yearFrom: params.yearFrom,
    yearTo: params.yearTo,
    minScore: params.minScore,
  };
}

/**
 * builds removable chip descriptors for the active facets
 *
 * genre facets carry one chip per picked id and the remove field holds the
 * remaining joined value, so dismissing one chip keeps its siblings
 *
 * @param params - the parsed url search params
 * @returns one chip per set facet value in display order
 */
export function filterChips(params: CatalogSearchParams): {
  key: FilterKey;
  label: string;
  value: string;
  remove: string | undefined;
}[] {
  const chips: {
    key: FilterKey;
    label: string;
    value: string;
    remove: string | undefined;
  }[] = [];

  for (const key of FILTER_KEYS) {
    const raw = params[key];

    if (raw === undefined) {
      continue;
    }

    if (key === "genreMode") {
      continue;
    }

    if (key === "genre" || key === "genreNot") {
      const ids = splitGenre(key === "genre" ? params.genre : params.genreNot);
      const label = key.replace(/[A-Z]/g, (char) => ` ${char.toLowerCase()}`);

      for (const [index, id] of ids.entries()) {
        const remaining = ids.filter((_, at) => at !== index);

        chips.push({ key, label, value: id, remove: joinGenre(remaining) });
      }

      continue;
    }

    chips.push({
      key,
      label: key.replace(/[A-Z]/g, (char) => ` ${char.toLowerCase()}`),
      value: String(raw),
      remove: undefined,
    });
  }

  return chips;
}
