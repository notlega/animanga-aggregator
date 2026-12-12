/**
 * lowercases the text and collapses every run of non letters or digits into
 * one space, so labels and titles compare structurally across providers
 *
 * unicode aware: non-latin titles survive normalisation
 *
 * @param value - the raw label or title
 * @returns the normalised text
 */
export function normaliseText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
