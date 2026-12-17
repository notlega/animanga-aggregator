import type { Database } from "@db/types";
import type { LibraryImportEntry } from "@library/types";
import type { MediaType } from "@libs/consts";
import { normaliseText } from "@libs/text";
import type { Kysely } from "kysely";

/** minimum dice similarity for a fuzzy match */
const FUZZY_THRESHOLD = 0.85;

/**
 * length-gate floor under the dice threshold
 *
 * dice cannot exceed 2min(a,b)/(a+b) over the two gram-set sizes, so a
 * candidate outside this ratio can never reach the threshold. string
 * lengths proxy the set sizes, the margin absorbs bigram dedup drift
 */
const LENGTH_GATE = FUZZY_THRESHOLD - 0.05;

/** maximum candidate ids stored on a review queue row */
const MAX_CANDIDATES = 5;

/** how an import entry resolved against the catalog */
export type MatchKind = "direct" | "fuzzy" | "ambiguous" | "unmatched";

/**
 * result of resolving one import entry against the catalog
 */
export interface MatchResult {
  kind: MatchKind;

  /** resolved catalog row, null unless direct or fuzzy */
  internalId: number | null;

  /** candidate internal ids, best match first */
  candidates: number[];

  /** similarity of the best candidate, 0-1 */
  similarity: number;
}

/**
 * builds the character bigram set of a normalised title
 *
 * @param value - an already normalised title
 * @returns the bigram set
 */
function bigrams(value: string): Set<string> {
  if (value.length < 2) {
    return new Set(value.length > 0 ? [value] : []);
  }

  const grams = new Set<string>();

  for (let i = 0; i < value.length - 1; i += 1) {
    grams.add(value.slice(i, i + 2));
  }

  return grams;
}

/**
 * dice coefficient over the bigram sets of two normalised titles
 *
 * @param left - first normalised title
 * @param right - second normalised title
 * @returns similarity 0-1
 */
function diceNormalised(left: string, right: string): number {
  const a = bigrams(left);
  const b = bigrams(right);

  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let shared = 0;

  for (const gram of a) {
    if (b.has(gram)) {
      shared += 1;
    }
  }

  return (2 * shared) / (a.size + b.size);
}

/**
 * dice coefficient over character bigrams of two titles
 *
 * @param a - first title
 * @param b - second title
 * @returns similarity 0-1
 */
export function diceSimilarity(a: string, b: string): number {
  return diceNormalised(normaliseText(a), normaliseText(b));
}

/**
 * one catalog row with its normalised title variants
 */
interface TitleCandidate {
  internalId: number;

  /** normalised title variants, empty strings removed */
  titles: string[];
}

/**
 * loads all catalog rows of one type with normalised title variants
 *
 * normalisation runs once per title here instead of once per comparison in
 * the fuzzy scan
 *
 * @param db - the kysely handle
 * @param mediaType - anime or manga
 * @returns candidates for fuzzy matching
 */
async function loadTitleCandidates(
  db: Kysely<Database>,
  mediaType: MediaType,
): Promise<TitleCandidate[]> {
  const rows = await db
    .selectFrom("media")
    .select(["internal_id", "title_romaji", "title_english", "title_native"])
    .where("type", "=", mediaType)
    .execute();

  return rows.map((row) => ({
    internalId: row.internal_id,
    titles: [row.title_romaji, row.title_english, row.title_native]
      .filter(
        (title): title is string => title !== null && title.trim().length > 0,
      )
      .map((title) => normaliseText(title))
      .filter((title) => title.length > 0),
  }));
}

/**
 * scores a candidate's titles against a normalised entry title
 *
 * candidates outside the length gate skip bigram work entirely
 *
 * @param candidate - the catalog row
 * @param title - the already normalised entry title
 * @returns the best similarity across the candidate's titles
 */
function bestSimilarity(candidate: TitleCandidate, title: string): number {
  let best = 0;

  for (const variant of candidate.titles) {
    if (
      variant.length === 0 ||
      title.length === 0 ||
      (2 * Math.min(variant.length, title.length)) /
        (variant.length + title.length) <
        LENGTH_GATE
    ) {
      continue;
    }

    best = Math.max(best, diceNormalised(variant, title));
  }

  return best;
}

/**
 * builds a resolver that matches import entries against the catalog
 *
 * direct matches come from the media_ids crosswalk, zero direct hits fall
 * back to dice bigram title similarity. the title pool loads lazily on the
 * first fuzzy miss and is reused for the rest of the import
 *
 * @param db - the kysely handle
 * @param providerId - the provider namespace to resolve refs against
 * @returns a resolver with an async resolve method
 */
export function createMatcher(db: Kysely<Database>, providerId: string) {
  let pool: Promise<Map<MediaType, TitleCandidate[]>> | null = null;

  function titlePool(): Promise<Map<MediaType, TitleCandidate[]>> {
    if (!pool) {
      pool = Promise.all([
        loadTitleCandidates(db, "anime"),
        loadTitleCandidates(db, "manga"),
      ]).then(
        ([anime, manga]) =>
          new Map([
            ["anime", anime],
            ["manga", manga],
          ]),
      );
    }

    return pool;
  }

  /**
   * resolves one import entry against the catalog
   *
   * @param entry - the normalised import entry
   * @returns the match result with candidates best first
   */
  async function resolve(entry: LibraryImportEntry): Promise<MatchResult> {
    const directRows = await db
      .selectFrom("media_ids")
      .innerJoin("media", "media.internal_id", "media_ids.internal_id")
      .select([
        "media_ids.internal_id",
        "media.title_romaji",
        "media.title_english",
      ])
      .where("media_ids.provider", "=", providerId)
      .where("media_ids.external_id", "=", entry.sourceRef)
      .where("media.type", "=", entry.mediaType)
      .execute();

    if (directRows.length === 1) {
      return {
        kind: "direct",
        internalId: directRows[0].internal_id,
        candidates: [directRows[0].internal_id],
        similarity: 1,
      };
    }

    if (directRows.length > 1) {
      const ranked = directRows
        .map((row) => ({
          internalId: row.internal_id,
          similarity: Math.max(
            diceSimilarity(row.title_romaji ?? "", entry.title),
            diceSimilarity(row.title_english ?? "", entry.title),
          ),
        }))
        .sort((a, b) => b.similarity - a.similarity);

      const decisive = ranked[0].similarity > ranked[1].similarity;

      return {
        kind: decisive ? "direct" : "ambiguous",
        internalId: decisive ? ranked[0].internalId : null,
        candidates: ranked.slice(0, MAX_CANDIDATES).map((r) => r.internalId),
        similarity: ranked[0].similarity,
      };
    }

    const candidates = await titlePool();
    const title = normaliseText(entry.title);
    const ranked = (candidates.get(entry.mediaType) ?? [])
      .map((candidate) => ({
        internalId: candidate.internalId,
        similarity: bestSimilarity(candidate, title),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, MAX_CANDIDATES);

    const best = ranked[0];
    const decisive = best !== undefined && best.similarity >= FUZZY_THRESHOLD;

    return {
      kind: decisive ? "fuzzy" : "unmatched",
      internalId: decisive ? best.internalId : null,
      candidates: ranked.map((r) => r.internalId),
      similarity: best?.similarity ?? 0,
    };
  }

  return { resolve };
}
