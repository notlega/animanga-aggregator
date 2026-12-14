import type { MediaType, NormalisedEntry } from "../../types";
import type { AniListMedia } from "./types";

/** strips "(eps 17, 21)" style annotations from anilist staff roles */
function cleanRole(role: string): string {
  const base = role.split("(")[0].trim();

  return base.length === 0 ? role.trim() : base;
}

/** "CHIEF_ANIMATION_DIRECTION" becomes "Chief Animation Direction", mixed case text passes through */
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

type StaffEdge = NonNullable<AniListMedia["staff"]>["edges"][number];

/** dedupes staff by full name, anilist emits one edge per role */
function dedupeStaff(edges: StaffEdge[]): NormalisedEntry["staff"] {
  const seen = new Map<string, string>();

  for (const edge of edges) {
    const name = edge.node.name.full;

    if (!seen.has(name)) {
      seen.set(name, titleCaseEnum(cleanRole(edge.role)));
    }
  }

  return [...seen.entries()].map(([name, role]) => ({ name, role }));
}

/**
 * maps one anilist media block to a NormalisedEntry, the single place that
 * knows both schemas
 *
 * anilist casing never escapes: ids land in refs as TEXT, enums are
 * canonicalised, scores and popularity pass through as raw inputs for build-db
 * idMal of 0 or null means unknown upstream, the ref key is omitted
 *
 * @param raw - the media block from the graphql response
 * @param type - which media type this crawl targets, the response does not echo it
 * @returns the normalised entry
 */
export function normaliseMedia(
  raw: AniListMedia,
  type: MediaType,
): NormalisedEntry {
  const refs: NormalisedEntry["refs"] = {};

  if (raw.idMal !== null && raw.idMal > 0) {
    refs.mal = String(raw.idMal);
  }

  return {
    provider: "anilist",
    externalId: String(raw.id),
    refs,
    type,
    titles: {
      romaji: raw.title?.romaji ?? "",
      english: raw.title?.english ?? null,
      native: raw.title?.native ?? null,
    },
    country: raw.countryOfOrigin,
    isAdult: raw.isAdult === true,
    coverUrl: raw.coverImage?.extraLarge ?? raw.coverImage?.large ?? null,
    genres: raw.genres ?? [],
    tags: (raw.tags ?? [])
      .filter((tag) => tag.name.length > 0)
      .map((tag) => ({ name: tag.name, rank: tag.rank ?? null })),
    studios: (raw.studios?.nodes ?? [])
      .map((node) => node.name)
      .filter((name) => name.length > 0),
    staff: dedupeStaff(raw.staff?.edges ?? []),
    score: raw.averageScore,
    scoreRaw: {
      value: raw.averageScore,
      scale: 100,
      votes: null,
      kind: "weighted",
    },
    popularity: raw.popularity,
    popularityRank: null,
    format: raw.format === null ? null : titleCaseEnum(raw.format),
    status: raw.status === null ? null : titleCaseEnum(raw.status),
    seasonYear: raw.seasonYear,
    startYear: raw.startDate?.year ?? null,
    synopsis: raw.description,
  };
}
