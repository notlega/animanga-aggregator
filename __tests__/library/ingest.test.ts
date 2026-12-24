import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { importEntries } from "@library/ingest";
import type { LibraryImportEntry, LibraryImportProvider } from "@library/types";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let db: Kysely<Database>;

beforeEach(async () => {
  db = await openDb(":memory:");
});

afterEach(async () => {
  await db.destroy();
});

const provider: LibraryImportProvider = {
  id: "mal",
  parse: () => [],
};

async function seedMedia(options: {
  type: string;
  externalId: string;
  titleRomaji: string;
  malRef: string;
}): Promise<number> {
  const [row] = await db
    .insertInto("media")
    .values({
      type: options.type,
      provider: "anilist",
      external_id: options.externalId,
      title_romaji: options.titleRomaji,
      updated_at: "2026-01-01T00:00:00Z",
    })
    .returning("internal_id")
    .execute();

  await db
    .insertInto("media_ids")
    .values({
      internal_id: row.internal_id,
      provider: "mal",
      external_id: options.malRef,
    })
    .execute();

  return row.internal_id;
}

function entry(
  overrides: Partial<LibraryImportEntry> = {},
): LibraryImportEntry {
  return {
    sourceRef: "1",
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

describe("importEntries", () => {
  it("creates the library row and the source row for a direct hit", async () => {
    const internalId = await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "1",
    });
    const stats = await importEntries(db, provider, [entry()]);

    expect(stats.direct).toBe(1);

    const library = await db.selectFrom("library").selectAll().execute();
    const sources = await db
      .selectFrom("library_sources")
      .selectAll()
      .execute();

    expect(library).toHaveLength(1);
    expect(library[0].internal_id).toBe(internalId);
    expect(library[0].status).toBe("completed");
    expect(library[0].progress).toBe(26);
    expect(sources[0].source).toBe("mal");
    expect(sources[0].source_ref).toBe("1");
  });

  it("skips entries of types outside the enabled set", async () => {
    await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "1",
    });
    const stats = await importEntries(
      db,
      provider,
      [entry()],
      new Set(["manga"]),
    );

    expect(stats.skipped).toBe(1);
    expect(stats.direct).toBe(0);

    const library = await db.selectFrom("library").selectAll().execute();
    const sources = await db
      .selectFrom("library_sources")
      .selectAll()
      .execute();

    expect(library).toHaveLength(0);
    expect(sources).toHaveLength(0);
  });

  it("updates the source row to the latest progress on re-import", async () => {
    await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "1",
    });
    await importEntries(db, provider, [entry({ progress: 10 })]);
    await importEntries(db, provider, [entry({ progress: 26 })]);

    const library = await db.selectFrom("library").selectAll().execute();

    expect(library[0].progress).toBe(26);
  });

  it("flags needs_review when a second source disagrees on status", async () => {
    const internalId = await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "1",
    });
    await importEntries(db, provider, [entry({ status: "completed" })]);

    await db
      .insertInto("library_sources")
      .values({
        internal_id: internalId,
        source: "tachiyomi",
        source_ref: "ext-1",
        status: "dropped",
        score: null,
        progress: 5,
        imported_at: "2026-01-02T00:00:00Z",
      })
      .execute();

    const stats = await importEntries(db, provider, [entry()]);
    const library = await db.selectFrom("library").selectAll().execute();

    expect(stats.divergent).toBe(1);
    expect(library[0].needs_review).toBe(1);
  });

  it("never touches a row the user edited by hand", async () => {
    const internalId = await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "1",
    });
    await importEntries(db, provider, [entry()]);

    await db
      .updateTable("library")
      .set({ status: "dropped", user_modified_at: "2026-01-03T00:00:00Z" })
      .where("internal_id", "=", internalId)
      .execute();

    await importEntries(db, provider, [
      entry({ status: "watching", progress: 5 }),
    ]);

    const library = await db.selectFrom("library").selectAll().execute();
    const sources = await db
      .selectFrom("library_sources")
      .selectAll()
      .execute();

    expect(library[0].status).toBe("dropped");
    expect(sources[0].status).toBe("watching");
  });

  it("queues unmatched entries once per source ref", async () => {
    await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Naruto",
      malRef: "1",
    });
    const queued = entry({ sourceRef: "500", title: "Zeta Gundam" });

    const first = await importEntries(db, provider, [queued]);
    const second = await importEntries(db, provider, [queued]);

    expect(first.unmatched).toBe(1);
    expect(second.unmatched).toBe(1);

    const queue = await db.selectFrom("review_queue").selectAll().execute();

    expect(queue).toHaveLength(1);
    expect(queue[0].media_type).toBe("anime");
    expect(queue[0].resolved).toBe(0);
  });

  it("is idempotent, a re-import produces identical stats", async () => {
    await seedMedia({
      type: "anime",
      externalId: "1",
      titleRomaji: "Cowboy Bebop",
      malRef: "1",
    });
    const entries = [
      entry(),
      entry({ sourceRef: "500", title: "Zeta Gundam" }),
    ];

    const first = await importEntries(db, provider, entries);
    const second = await importEntries(db, provider, entries);

    expect(second).toStrictEqual(first);
  });
});
