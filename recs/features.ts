import type { Kysely } from "kysely";

import type { Database } from "../db/types";
import type { FeatureBlocks } from "./score";

export const CHUNK = 500;

/**
 * loads feature blocks for many media rows in batches
 *
 * canonical taxonomy ids are the vocabulary, provider raw names never mix
 * studios live in media_people with role = "studio". every staff role counts:
 * jaccard in the scoring fns keeps author-heavy matches bounded
 *
 * @param db - open catalog database
 * @param internalIds - candidate row ids
 * @returns feature blocks keyed by internal id
 */
export async function loadFeatureMaps(
  db: Kysely<Database>,
  internalIds: number[],
): Promise<Map<number, FeatureBlocks>> {
  const maps = new Map<number, FeatureBlocks>();

  for (const id of internalIds) {
    maps.set(id, {
      genres: new Set(),
      tags: new Map(),
      studios: new Set(),
      staff: new Set(),
    });
  }

  for (let i = 0; i < internalIds.length; i += CHUNK) {
    const chunk = internalIds.slice(i, i + CHUNK);

    const genres = await db
      .selectFrom("media_genres")
      .select(["internal_id", "canonical_id"])
      .where("internal_id", "in", chunk)
      .execute();

    for (const row of genres) {
      maps.get(row.internal_id)?.genres.add(row.canonical_id);
    }

    const tags = await db
      .selectFrom("media_tags")
      .select(["internal_id", "canonical_id", "rank"])
      .where("internal_id", "in", chunk)
      .execute();

    for (const row of tags) {
      if (row.canonical_id !== null) {
        maps.get(row.internal_id)?.tags.set(row.canonical_id, row.rank);
      }
    }

    const people = await db
      .selectFrom("media_people")
      .select(["internal_id", "person", "role"])
      .where("internal_id", "in", chunk)
      .execute();

    for (const row of people) {
      const blocks = maps.get(row.internal_id);

      if (blocks === undefined) {
        continue;
      }

      if (row.role === "studio") {
        blocks.studios.add(row.person);
      } else {
        blocks.staff.add(`${row.person}:${row.role}`);
      }
    }
  }

  return maps;
}
