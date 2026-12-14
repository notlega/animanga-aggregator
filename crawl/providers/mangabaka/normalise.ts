import type { NormalisedEntry } from "../../types";
import type { SeriesBundle } from "./types";

/** dump publication statuses, anilist canonical casing */
const STATUS_MAP: Record<string, string> = {
  completed: "Finished",
  releasing: "Releasing",
  upcoming: "Not Yet Released",
  cancelled: "Cancelled",
  hiatus: "Hiatus",
};

/** dump tag weights on the 0-100 rank scale, unweighted stays null like the recs convention */
const WEIGHT_MAP: Record<string, number> = {
  defining: 90,
  core: 70,
  recurrent: 40,
  incidental: 20,
};

/** bcp 47 original languages to anilist country codes */
const COUNTRY_MAP: Record<string, string> = {
  ja: "JP",
  ko: "KR",
};

/**
 * maps an original language to a country code
 *
 * zh-Hant variants are taiwan, the remaining zh variants are china, languages
 * outside the four facet countries return null
 *
 * @param language - the bcp 47 original_language column
 * @returns the country code or null
 */
function countryOf(language: string | null): string | null {
  if (language === null) {
    return null;
  }

  if (language in COUNTRY_MAP) {
    return COUNTRY_MAP[language];
  }

  if (language.startsWith("zh-Hant")) {
    return "TW";
  }

  if (language.startsWith("zh")) {
    return "CN";
  }

  return null;
}

/**
 * extracts the publication year from a dump start date
 *
 * @param series - the series row
 * @returns the year, null when the date is absent
 */
function startYearOf(series: {
  published_start_date: string | null;
}): number | null {
  const match = /^(\d{4})/.exec(series.published_start_date ?? "");

  return match === null ? null : Number(match[1]);
}

/**
 * parses an authors or artists json column into staff entries
 *
 * @param json - the raw json text, null when the column is empty
 * @param role - the role to credit, Author or Artist
 * @returns the staff entries
 */
function parsePeople(
  json: string | null,
  role: string,
): NormalisedEntry["staff"] {
  if (json === null) {
    return [];
  }

  let names: unknown;

  try {
    names = JSON.parse(json);
  } catch {
    return [];
  }

  if (!Array.isArray(names)) {
    return [];
  }

  return names
    .filter((name): name is string => typeof name === "string")
    .map((name) => ({ name, role }));
}

/**
 * title-cases a single-word dump type
 *
 * @param value - the dump type, e.g. "manhwa"
 * @returns the stored format casing, e.g. "Manhwa"
 */
function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * maps one mangabaka dump series to a NormalisedEntry, the single place that
 * knows both schemas
 *
 * dump casing never escapes: the type rekeys to manga with the dump type
 * carried into format, statuses canonicalise, rating passes through raw. the
 * provider has its own editorial adult verdict via content_rating, so the
 * taxonomy is never consulted for this provider
 *
 * @param bundle - the series row with its titles, tags, stats and sources
 * @returns the normalised entry
 */
export function normaliseSeries(bundle: SeriesBundle): NormalisedEntry {
  const { series, titles, tags, stats, sources } = bundle;
  const refs: NormalisedEntry["refs"] = {};

  for (const source of sources) {
    if (source.id === null) {
      continue;
    }

    if (source.provider === "anilist") {
      refs.anilist = source.id;
    }

    if (source.provider === "my_anime_list") {
      refs.mal = source.id;
    }
  }

  const native = titles.find((title) => title.traits.includes('"native"'));
  const enOfficial = titles.find(
    (title) => title.language === "en" && title.traits.includes('"official"'),
  );
  const enAny = titles.find((title) => title.language === "en");
  const romanised = titles.find((title) => title.language.endsWith("-Latn"));
  const fallback = titles.find((title) => title.is_primary === 1) ?? titles[0];

  return {
    provider: "mangabaka",
    externalId: String(series.id),
    refs,
    type: "manga",
    titles: {
      romaji: (romanised ?? enAny ?? fallback)?.title ?? "",
      english: (enOfficial ?? enAny)?.title ?? null,
      native: native?.title ?? null,
    },
    country: countryOf(series.original_language),
    coverUrl:
      series.cover_url_template
        ?.replace("{width}", "480")
        .replace("{format}", "jpg") ?? null,
    genres: tags
      .filter((tag) => tag.is_genre === 1 && tag.is_spoiler !== 1)
      .map((tag) => tag.name),
    tags: tags
      .filter((tag) => tag.is_genre === 0 && tag.is_spoiler !== 1)
      .map((tag) => ({ name: tag.name, rank: WEIGHT_MAP[tag.weight] ?? null })),
    studios: [],
    staff: [
      ...parsePeople(series.authors, "Author"),
      ...parsePeople(series.artists, "Artist"),
    ],
    score: stats?.rating ?? null,
    scoreRaw:
      stats === null
        ? null
        : {
            value: stats.rating,
            scale: 100,
            votes: stats.rating_count,
            kind: "aggregate",
          },
    popularity: null,
    popularityRank: stats?.popularity_global_current ?? null,
    format: titleCase(series.type),
    status: STATUS_MAP[series.status] ?? null,
    seasonYear: null,
    startYear: startYearOf(series),
    synopsis: series.description,
    isAdult:
      series.content_rating === "erotica" ||
      series.content_rating === "pornographic",
  };
}
