import type { LibraryStatus } from "@db/types";

const COUNTRY_LABELS: Record<string, string> = {
  JP: "manga",
  KR: "manhwa",
  CN: "manhua",
  TW: "manhua",
};

const STATUS_LABELS: Record<LibraryStatus, string> = {
  watching: "watching",
  reading: "reading",
  completed: "completed",
  on_hold: "on hold",
  dropped: "dropped",
  planning: "planning",
};

/**
 * derives the manga/manhwa/manhua label from country of origin
 *
 * @param country - country of origin, null for unknown
 * @returns the label, "other" when the country carries no mapping
 */
export function countryLabel(country: string | null): string {
  if (country === null) {
    return "other";
  }

  return COUNTRY_LABELS[country] ?? "other";
}

/**
 * renders a library status for display
 *
 * @param status - the stored status enum value
 * @returns human readable label
 */
export function statusLabel(status: LibraryStatus): string {
  return STATUS_LABELS[status];
}

/**
 * renders a 0-10 score with one decimal, "-" for none
 *
 * @param score - score or null
 * @returns display form
 */
export function scoreLabel(score: number | null): string {
  if (score === null) {
    return "-";
  }

  return score.toFixed(1);
}

/**
 * renders popularity compactly, 87908 -> 87.9k
 *
 * @param popularity - absolute count or null
 * @returns display form
 */
export function countLabel(popularity: number | null): string {
  if (popularity === null) {
    return "-";
  }

  if (popularity >= 1_000_000) {
    return `${(popularity / 1_000_000).toFixed(1)}m`;
  }

  if (popularity >= 1000) {
    return `${(popularity / 1000).toFixed(1)}k`;
  }

  return String(popularity);
}

/**
 * builds the external link for a provider claim
 *
 * @param provider - provider namespace
 * @param externalId - the provider's id
 * @param type - media type, anilist and mal urls need it
 * @returns absolute url, null for providers without a public scheme
 */
export function refUrl(
  provider: string,
  externalId: string,
  type: string,
): string | null {
  if (provider === "anilist") {
    return `https://anilist.co/${type}/${externalId}`;
  }

  if (provider === "mal") {
    return `https://myanimelist.net/${type}/${externalId}`;
  }

  if (provider === "mangabaka") {
    return `https://mangabaka.org/${externalId}`;
  }

  return null;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  hellip: "…",
  mdash: "—",
  ndash: "–",
};

/**
 * splits an anilist synopsis into plain text segments
 *
 * provider descriptions carry html tags, entities and ~!...!~ spoiler
 * markers, none of which render as text; tags strip, known entities
 * decode, unknown entities drop, spoiler markers split their content out
 *
 * @param raw - the provider synopsis
 * @returns the text segments with their spoiler flag
 */
export function synopsisSegments(
  raw: string,
): { text: string; spoiler: boolean }[] {
  const parts = raw.split(/(~!.*?!~)/s);

  return parts
    .map((part) => {
      const spoiler = part.startsWith("~!") && part.endsWith("!~");
      const text = (spoiler ? part.slice(2, -2) : part)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&(#\d+|[a-z]+);/gi, (_entity, body: string) => {
          if (body.startsWith("#")) {
            return String.fromCodePoint(Number(body.slice(1)));
          }

          return ENTITIES[body.toLowerCase()] ?? "";
        });

      return { text, spoiler };
    })
    .filter((segment) => segment.text.trim().length > 0);
}
