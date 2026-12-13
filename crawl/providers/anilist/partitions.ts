import type { MediaType, PartitionSpec } from "../../types";

const ANIME_FORMATS = [
  "TV",
  "TV_SHORT",
  "MOVIE",
  "OVA",
  "ONA",
  "SPECIAL",
  "MUSIC",
] as const;
const MANGA_FORMATS = ["MANGA", "NOVEL", "ONE_SHOT"] as const;

/**
 * format:isAdult pairs that overflowed the anilist 5000-entry page depth cap
 * during live probes (2026-12). these walk one seasonYear at a time instead of
 * a single flat walk
 */
const YEAR_SPLIT: Record<MediaType, ReadonlySet<string>> = {
  anime: new Set(["TV:false"]),
  manga: new Set([
    "MANGA:false",
    "MANGA:true",
    "NOVEL:false",
    "ONE_SHOT:false",
    "ONE_SHOT:true",
  ]),
};

export interface AniListPartition extends PartitionSpec {
  /** graphql filter fragment, e.g. "format: TV, isAdult: false" */
  filters: string;
}

const FIRST_YEAR = 1917;
const FIRST_TV_YEAR = 1963;

/** current year at process start, so january crawls never miss the newest season */
const LAST_YEAR = new Date().getFullYear();

/**
 * enumerates the anilist partition list for one media type
 *
 * partitions are disjoint (format x isAdult x year never overlap), so a full
 * walk visits every entry exactly once. anime slices filter on seasonYear,
 * manga slices on a startDate calendar-year bucket because manga rows carry no
 * seasonYear. anilist normalises partial dates (null month/day) to year*10000,
 * which the original (year-1)1231..(year+1)0101 bounds matched in two adjacent
 * buckets — 8497 duplicate fetches in the 2026-12-14 crawl — so the upper
 * bound is the bucket's own 1231, live-verified 2026-12-14. entries with null
 * dates and exact 1231 dates inside year-split partitions are unreachable, a
 * small known gap
 *
 * @param type - which media type to enumerate
 * @returns the deterministic partition list
 */
export function anilistPartitions(type: MediaType): AniListPartition[] {
  const specs: AniListPartition[] = [];
  const formats = type === "anime" ? ANIME_FORMATS : MANGA_FORMATS;
  const firstYear = type === "anime" ? FIRST_TV_YEAR : FIRST_YEAR;

  for (const format of formats) {
    for (const isAdult of [false, true]) {
      if (YEAR_SPLIT[type].has(`${format}:${isAdult}`)) {
        for (let year = firstYear; year <= LAST_YEAR; year += 1) {
          const filters =
            type === "anime"
              ? `format: ${format}, isAdult: ${isAdult}, seasonYear: ${year}`
              : `format: ${format}, isAdult: ${isAdult}, startDate_greater: ${year - 1}1231, startDate_lesser: ${year}1231`;

          specs.push({
            key: `${type}-${format}-${isAdult}-${year}`,
            filters,
          });
        }

        continue;
      }

      specs.push({
        key: `${type}-${format}-${isAdult}`,
        filters: `format: ${format}, isAdult: ${isAdult}`,
      });
    }
  }

  return specs;
}
