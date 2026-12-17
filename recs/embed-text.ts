export interface EmbedWork {
  /** romaji title, null when the provider publishes none */
  titleRomaji: string | null;

  /** english title, null when the provider publishes none */
  titleEnglish: string | null;

  /** native script title, null when the provider publishes none */
  titleNative: string | null;

  /** provider synopsis with markup, null when absent */
  synopsis: string | null;

  /** canonical genre ids */
  genres: string[];

  /** canonical tag ids with provider rank, null where absent */
  tags: { id: string; rank: number | null }[];
}

/** works with a description shorter than this get titles in their text */
const THIN_DESCRIPTION = 40;

/** top ranked tags kept in the text */
const TAG_LIMIT = 10;

/** char budget for the final text, ~3.7 chars per token leaves headroom under 512 */
const CHAR_BUDGET = 1800;

/** default tag rank when the provider publishes none */
const DEFAULT_RANK = 50;

/**
 * strips html tags and common entities from a provider synopsis
 *
 * @param raw - the raw description
 * @returns the plain text
 */
export function stripSynopsis(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * builds the text one work gets embedded as
 * rich works embed genres, tags and description only, titles are proper noun
 * noise that pulls false neighbours; thin works get titles because their
 * feature text alone would be near empty
 *
 * @param work - the normalised work fields
 * @returns the text to embed
 */
export function buildEmbedText(work: EmbedWork): string {
  const tags = [...work.tags]
    .sort(
      (left, right) =>
        (left.rank ?? DEFAULT_RANK) - (right.rank ?? DEFAULT_RANK),
    )
    .slice(0, TAG_LIMIT)
    .map((tag) => tag.id);

  const meta = [...work.genres, ...tags].join(", ");
  const description =
    work.synopsis === null ? "" : stripSynopsis(work.synopsis);

  let text: string;

  if (description.length >= THIN_DESCRIPTION) {
    text = `${meta}. ${description}`;
  } else {
    const titles = [
      work.titleRomaji,
      work.titleEnglish,
      work.titleNative,
    ].filter((title): title is string => title !== null && title.length > 0);

    text = `${titles.join(" / ")}. ${meta}`;
  }

  return text.slice(0, CHAR_BUDGET).trim();
}
