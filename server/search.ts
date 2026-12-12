import type { Database } from "@db/types";
import type { Kysely } from "kysely";
import MiniSearch from "minisearch";

export interface SearchIndex {
  search(query: string, limit: number): number[];
  size(): number;
}

interface IndexDoc {
  internal_id: number;
  title_romaji: string | null;
  title_english: string | null;
  title_native: string | null;
  type: string;
}

const searchOptions = {
  prefix: true,
  fuzzy: 0.2,
} as const;

/**
 * builds the in-memory search index from the media table
 *
 * @param db - open catalog database
 * @returns index querying titles by prefix and light fuzz
 */
export async function loadSearchIndex(
  db: Kysely<Database>,
): Promise<SearchIndex> {
  const rows = await db
    .selectFrom("media")
    .select([
      "internal_id",
      "title_romaji",
      "title_english",
      "title_native",
      "type",
    ])
    .execute();

  const index = new MiniSearch<IndexDoc>({
    idField: "internal_id",
    fields: ["title_romaji", "title_english", "title_native"],
    storeFields: ["type"],
  });

  index.addAll(rows);

  return {
    search(query, limit) {
      const trimmed = query.trim();

      if (trimmed === "") {
        return [];
      }

      return index
        .search(trimmed, searchOptions)
        .slice(0, limit)
        .map((hit) => hit.id);
    },
    size() {
      return rows.length;
    },
  };
}
