import type { MediaType, NormalisedEntry } from "@crawl/types";

/** edge payload genre block, the name is all the pipeline consumes */
interface NamedBlock {
  name: string;
}

/**
 * jikan-edge /full payload, camelCase
 *
 * live-verified 2026-12-23 against jikan.lucashdo.com /v1/anime/1/full and
 * /v1/manga/1/full. the edge carries no explicit_genres block and flattens
 * manga authors to name-only, so staff roles default to Story & Art
 */
export interface MalEdgeFullPayload {
  malId: number;

  title: string | null;

  titleEnglish: string | null;

  titleJapanese: string | null;

  type: string | null;

  status: string | null;

  year: number | null;

  score: number | null;

  scoredBy: number | null;

  /** rank by score */
  rank: number | null;

  /** popularity rank ordinal */
  popularity: number | null;

  members: number | null;

  synopsis: string | null;

  imageUrl: string | null;

  genres: NamedBlock[];

  themes: NamedBlock[];

  demographics: NamedBlock[];

  studios: NamedBlock[];

  authors?: { name: string }[];

  aired?: { from: string | null } | null;

  published?: { from: string | null } | null;
}

/**
 * tenrai /full payload, the jikan-v4 snake_case dialect
 *
 * live-verified 2026-12-23 against api.tenrai.org/v1/anime/1/full and
 * /v1/manga/1/full. adult genres live in explicit_genres, authors flatten to
 * the person's name plus the role, covers sit under images.jpg.large_image_url
 */
export interface MalV4FullPayload {
  mal_id: number;

  title: string | null;

  title_english: string | null;

  title_japanese: string | null;

  type: string | null;

  status: string | null;

  year: number | null;

  score: number | null;

  scored_by: number | null;

  /** rank by score */
  rank: number | null;

  /** popularity rank ordinal */
  popularity: number | null;

  members: number | null;

  synopsis: string | null;

  images?: { jpg?: { large_image_url?: string | null } } | null;

  genres: NamedBlock[];

  explicit_genres?: NamedBlock[];

  themes: NamedBlock[];

  demographics: NamedBlock[];

  studios: NamedBlock[];

  authors?: { name: string; role: string }[];

  aired?: { from: string | null } | null;

  published?: { from: string | null } | null;
}

/** dialect-normalised fields both wire shapes project onto before assembly */
interface MalCommon {
  malId: number;

  titles: { romaji: string; english: string | null; native: string | null };

  format: string | null;

  status: string | null;

  genres: string[];

  adultGenres: string[];

  themes: string[];

  demographics: string[];

  studios: string[];

  staff: { name: string; role: string }[];

  score: number | null;

  scoredBy: number | null;

  rank: number | null;

  popularityRank: number | null;

  members: number | null;

  synopsis: string | null;

  coverUrl: string | null;

  seasonYear: number | null;

  startYear: number | null;
}

/** "TV" becomes "Tv", mixed case text like "Finished Airing" passes through */
function titleCaseEnum(value: string): string {
  if (value === "" || value !== value.toUpperCase()) {
    return value;
  }

  return value
    .toLowerCase()
    .split(/[\s_]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** pulls the names out of a genre or theme block list */
function names(blocks: NamedBlock[] | undefined): string[] {
  return (blocks ?? [])
    .map((block) => block.name)
    .filter((name) => name.length > 0);
}

/** reads the origin year out of an aired or published start date */
function startYearOf(from: string | null | undefined): number | null {
  if (from === null || from === undefined || from.length < 4) {
    return null;
  }

  const year = Number(from.slice(0, 4));

  return Number.isInteger(year) ? year : null;
}

/**
 * projects the edge dialect onto the common fields
 *
 * @param payload - the data block of an edge /full envelope
 * @returns the common fields
 */
function fromEdge(payload: MalEdgeFullPayload): MalCommon {
  const genres = names(payload.genres);

  return {
    malId: payload.malId,
    titles: {
      romaji: payload.title ?? "",
      english: payload.titleEnglish ?? null,
      native: payload.titleJapanese ?? null,
    },
    format: payload.type,
    status: payload.status,
    genres,
    adultGenres: genres.filter((name) => name === "Hentai"),
    themes: names(payload.themes),
    demographics: names(payload.demographics),
    studios: names(payload.studios),
    staff: (payload.authors ?? []).map((author) => ({
      name: author.name,
      role: "Story & Art",
    })),
    score: payload.score,
    scoredBy: payload.scoredBy,
    rank: payload.rank,
    popularityRank: payload.popularity,
    members: payload.members,
    synopsis: payload.synopsis,
    coverUrl: payload.imageUrl,
    seasonYear: payload.year,
    startYear: startYearOf(payload.aired?.from ?? payload.published?.from),
  };
}

/**
 * projects the v4 dialect onto the common fields
 *
 * @param payload - the data block of a tenrai /full envelope
 * @returns the common fields
 */
function fromV4(payload: MalV4FullPayload): MalCommon {
  return {
    malId: payload.mal_id,
    titles: {
      romaji: payload.title ?? "",
      english: payload.title_english ?? null,
      native: payload.title_japanese ?? null,
    },
    format: payload.type,
    status: payload.status,
    genres: names(payload.genres),
    adultGenres: names(payload.explicit_genres),
    themes: names(payload.themes),
    demographics: names(payload.demographics),
    studios: names(payload.studios),
    staff: (payload.authors ?? []).map((author) => ({
      name: author.name,
      role: author.role,
    })),
    score: payload.score,
    scoredBy: payload.scored_by,
    rank: payload.rank,
    popularityRank: payload.popularity,
    members: payload.members,
    synopsis: payload.synopsis,
    coverUrl: payload.images?.jpg?.large_image_url ?? null,
    seasonYear: payload.year,
    startYear: startYearOf(payload.aired?.from ?? payload.published?.from),
  };
}

/**
 * maps one mal /full payload of either dialect to a NormalisedEntry, the
 * single place that knows all three schemas
 *
 * mal exposes no origin country and no anime staff list, so country stays
 * null and anime staff stay empty. the members count is the popularity the
 * pipeline reads downstream, the two rank ordinals ride alongside it. adult
 * works carry the Hentai genre on the edge and an explicit_genres block on
 * tenrai, payloads have no rating field to read instead
 *
 * @param payload - the data block of an edge or v4 /full envelope
 * @param type - which media type this crawl targets
 * @returns the normalised entry
 */
export function normaliseMalEntry(
  payload: MalEdgeFullPayload | MalV4FullPayload,
  type: MediaType,
): NormalisedEntry {
  const common = "mal_id" in payload ? fromV4(payload) : fromEdge(payload);

  return {
    provider: "mal",
    externalId: String(common.malId),
    refs: {},
    type,
    titles: common.titles,
    country: null,
    isAdult: common.adultGenres.includes("Hentai"),
    coverUrl: common.coverUrl,
    genres: common.genres,
    tags: [...common.themes, ...common.demographics].map((name) => ({
      name,
      rank: null,
    })),
    studios: common.studios,
    staff: common.staff,
    score: common.score,
    scoreRaw: {
      value: common.score,
      scale: 10,
      votes: common.scoredBy,
      rank: common.rank,
      kind: "mean",
    },
    popularity: common.members,
    popularityRank: common.popularityRank,
    format: common.format === null ? null : titleCaseEnum(common.format),
    status: common.status === null ? null : titleCaseEnum(common.status),
    seasonYear: common.seasonYear,
    startYear: common.startYear,
    synopsis: common.synopsis,
  };
}
