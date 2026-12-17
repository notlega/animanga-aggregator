import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { createMatcher, diceSimilarity } from "@library/match";
import type { LibraryImportEntry } from "@library/types";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let db: Kysely<Database>;

beforeEach(async () => {
  db = await openDb(":memory:");
});

afterEach(async () => {
  await db.destroy();
});

async function seedMedia(options: {
  type: string;
  externalId: string;
  titleRomaji?: string;
  titleEnglish?: string;
  malRef?: string;
}): Promise<number> {
  const [row] = await db
    .insertInto("media")
    .values({
      type: options.type,
      provider: "anilist",
      external_id: options.externalId,
      title_romaji: options.titleRomaji ?? null,
      title_english: options.titleEnglish ?? null,
      updated_at: "2026-01-01T00:00:00Z",
    })
    .returning("internal_id")
    .execute();

  if (options.malRef) {
    await db
      .insertInto("media_ids")
      .values({
        internal_id: row.internal_id,
        provider: "mal",
        external_id: options.malRef,
      })
      .execute();
  }

  return row.internal_id;
}

function entry(
  overrides: Partial<LibraryImportEntry> = {},
): LibraryImportEntry {
  return {
    sourceRef: "999",
    title: "Cowboy Bebop",
    mediaType: "anime",
    status: "completed",
    score: 9,
    progress: 26,
    startDate: null,
    finishDate: null,
    ...overrides,
  };
}

describe("diceSimilarity", () => {
  it("scores identical titles at 1 and unrelated at low", () => {
    expect(diceSimilarity("Cowboy Bebop", "cowboy    bebop!")).toBe(1);
    expect(diceSimilarity("Cowboy Bebop", "Naruto")).toBeLessThan(0.3);
  });
});

describe("createMatcher", () => {
  it("resolves a direct crosswalk hit", async () => {
    const internalId = await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "1",
    });
    const matcher = createMatcher(db, "mal");
    const result = await matcher.resolve(entry({ sourceRef: "1" }));

    expect(result.kind).toBe("direct");
    expect(result.internalId).toBe(internalId);
  });

  it("breaks a multi-candidate crosswalk with a decisive title", async () => {
    await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "7",
    });
    await seedMedia({
      type: "anime",
      externalId: "2",
      titleRomaji: "Naruto",
      malRef: "7",
    });
    const matcher = createMatcher(db, "mal");
    const result = await matcher.resolve(entry({ sourceRef: "7" }));

    expect(result.kind).toBe("direct");
    expect(result.candidates).toHaveLength(2);
  });

  it("flags a multi-candidate crosswalk tie as ambiguous", async () => {
    await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "One Piece",
      malRef: "7",
    });
    await seedMedia({
      type: "anime",
      externalId: "2",
      titleRomaji: "One Piece",
      malRef: "7",
    });
    const matcher = createMatcher(db, "mal");
    const result = await matcher.resolve(entry({ sourceRef: "7" }));

    expect(result.kind).toBe("ambiguous");
    expect(result.internalId).toBeNull();
  });

  it("falls back to fuzzy title similarity", async () => {
    const internalId = await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Kawaii wa Kimi no Mono",
    });
    const matcher = createMatcher(db, "mal");
    const result = await matcher.resolve(
      entry({ sourceRef: "100", title: '"Kawaii" wa Kimi no Mono' }),
    );

    expect(result.kind).toBe("fuzzy");
    expect(result.internalId).toBe(internalId);
  });

  it("queues a no-hit entry as unmatched with ranked candidates", async () => {
    await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Naruto",
    });
    const matcher = createMatcher(db, "mal");
    const result = await matcher.resolve(
      entry({ sourceRef: "100", title: "Zeta Gundam" }),
    );

    expect(result.kind).toBe("unmatched");
    expect(result.internalId).toBeNull();
    expect(result.candidates).toHaveLength(1);
  });

  it("keeps a threshold match findable when punctuation shifts lengths", async () => {
    const internalId = await seedMedia({
      type: "anime",
      externalId: "3",
      titleRomaji: "Mushoku Tensei Isekai Ittara Honki Dasu",
    });
    const matcher = createMatcher(db, "mal");
    const result = await matcher.resolve(
      entry({
        sourceRef: "101",
        title: "Mushoku Tensei!! Isekai Ittara Honki Dasu",
      }),
    );

    expect(result.kind).toBe("fuzzy");
    expect(result.internalId).toBe(internalId);
  });

  it("skips a length-impossible candidate without breaking the scan", async () => {
    await seedMedia({
      type: "anime",
      externalId: "4",
      titleRomaji:
        "Meiou-sama ga Michi wo Yuku Sou Desu yo ne Kakkokari no Chou Nagai Titlename",
    });
    const matcher = createMatcher(db, "mal");
    const result = await matcher.resolve(
      entry({ sourceRef: "102", title: "Naruto" }),
    );

    expect(result.kind).toBe("unmatched");
  });
});
