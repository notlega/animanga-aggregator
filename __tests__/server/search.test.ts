import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { loadSearchIndex } from "@server/search";
import type { Kysely } from "kysely";
import { beforeEach, describe, expect, it } from "vitest";

describe("search index", () => {
  let db: Kysely<Database>;

  beforeEach(async () => {
    db = await openDb(":memory:");

    const now = new Date().toISOString();

    await db
      .insertInto("media")
      .values([
        {
          internal_id: 1,
          provider: "anilist",
          external_id: "1",
          type: "anime",
          title_romaji: "Popular Show",
          title_english: null,
          title_native: null,
          updated_at: now,
        },
        {
          internal_id: 2,
          provider: "anilist",
          external_id: "2",
          type: "manga",
          title_romaji: null,
          title_english: "Quiet Manga",
          title_native: null,
          updated_at: now,
        },
        {
          internal_id: 3,
          provider: "anilist",
          external_id: "3",
          type: "manga",
          title_romaji: "Azure Manga",
          title_english: null,
          title_native: null,
          updated_at: now,
        },
      ])
      .execute();
  });

  it("finds titles by romaji prefix", async () => {
    const index = await loadSearchIndex(db);
    const ids = index.search("pop", 10);

    expect(ids).toEqual([1]);
    expect(index.size()).toBe(3);
  });

  it("finds titles by english fallback", async () => {
    const index = await loadSearchIndex(db);
    const ids = index.search("quiet", 10);

    expect(ids).toEqual([2]);
  });

  it("returns empty for blank queries", async () => {
    const index = await loadSearchIndex(db);

    expect(index.search("   ", 10)).toEqual([]);
  });

  it("respects the limit", async () => {
    const index = await loadSearchIndex(db);

    expect(index.search("m", 1)).toHaveLength(1);
    expect(index.search("m", 10)).toHaveLength(2);
  });
});
