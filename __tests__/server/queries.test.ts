import { deriveScoreRanks } from "@db/build-db";
import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { applyLibraryEdit, resolveReviewEntry } from "@library/edit";
import {
  browsePage,
  libraryList,
  mediaDetail,
  reviewQueueList,
} from "@server/queries";
import type { InsertObject, Kysely } from "kysely";
import { beforeEach, describe, expect, it } from "vitest";

describe("server queries", () => {
  let db: Kysely<Database>;

  beforeEach(async () => {
    db = await openDb(":memory:");
    await seed();
  });

  async function seed(): Promise<void> {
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
          title_english: "Popular Show EN",
          cover_url: "https://s4.anilist.co/1.jpg",
          popularity: 900,
          score: 85,
          country_of_origin: "JP",
          updated_at: now,
        },
        {
          internal_id: 2,
          provider: "anilist",
          external_id: "2",
          type: "manga",
          title_romaji: "Quiet Manga",
          popularity: 100,
          score: 70,
          updated_at: now,
        },
        {
          internal_id: 3,
          provider: "anilist",
          external_id: "3",
          type: "anime",
          title_romaji: "Mid Show",
          season_year: 2021,
          popularity: 500,
          score: 60,
          updated_at: now,
        },
      ])
      .execute();

    await db
      .insertInto("media_genres")
      .values([
        {
          internal_id: 1,
          canonical_id: "sci-fi",
          provider: "anilist",
          raw: "Sci-Fi",
        },
        {
          internal_id: 3,
          canonical_id: "sci-fi",
          provider: "anilist",
          raw: "Sci-Fi",
        },
      ])
      .execute();

    await db
      .insertInto("media_tags")
      .values({
        internal_id: 1,
        canonical_id: "space",
        provider: "anilist",
        raw: "Space",
        rank: 90,
      })
      .execute();

    await db
      .insertInto("media_people")
      .values({ internal_id: 1, person: "Studio X", role: "studio" })
      .execute();

    await db
      .insertInto("media_ids")
      .values({ internal_id: 1, provider: "mal", external_id: "21" })
      .execute();

    await db
      .insertInto("library")
      .values({
        internal_id: 1,
        status: "watching",
        score: 8,
        progress: 3,
        needs_review: 1,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto("library_sources")
      .values({
        internal_id: 1,
        source: "mal",
        source_ref: "21",
        status: "watching",
        score: 8,
        progress: 3,
        imported_at: now,
      })
      .execute();

    await db
      .insertInto("review_queue")
      .values({
        raw_title: "Unknown Thing",
        source: "mal",
        source_ref: "999",
        media_type: "manga",
        candidates: JSON.stringify([2]),
        resolved: 0,
      })
      .execute();
  }

  it("orders browse by popularity desc and reports total", async () => {
    const result = await browsePage(db, 1);

    expect(result.total).toBe(3);
    expect(result.rows.map((row) => row.title)).toEqual([
      "Popular Show",
      "Mid Show",
      "Quiet Manga",
    ]);
    expect(result.rows[0]?.cover_url).toBe("https://s4.anilist.co/1.jpg");
  });

  it("offsets browse pages", async () => {
    const result = await browsePage(db, 2);

    expect(result.rows).toHaveLength(0);
    expect(result.total).toBe(3);
  });

  it("filters browse by type, country, genre and min score", async () => {
    const anime = await browsePage(db, 1, { type: "anime" });

    expect(anime.rows.map((row) => row.internal_id)).toEqual([1, 3]);

    const japanese = await browsePage(db, 1, { country: "JP", minScore: 80 });

    expect(japanese.rows.map((row) => row.internal_id)).toEqual([1]);

    const sciFi = await browsePage(db, 1, { genres: ["sci-fi"] });

    expect(sciFi.rows.map((row) => row.internal_id)).toEqual([1, 3]);

    const none = await browsePage(db, 1, { type: "manga", minScore: 90 });

    expect(none.rows).toHaveLength(0);
    expect(none.total).toBe(0);
  });

  it("filters browse by year across the coalesced year column", async () => {
    await db
      .updateTable("media")
      .set({ start_year: 1998 })
      .where("internal_id", "=", 1)
      .execute();

    const recent = await browsePage(db, 1, { yearFrom: 2020 });

    expect(recent.rows.map((row) => row.internal_id)).toEqual([3]);

    const classic = await browsePage(db, 1, { yearTo: 2000 });

    expect(classic.rows.map((row) => row.internal_id)).toEqual([1]);
  });

  it("hides adult rows unless the nsfw filter is set", async () => {
    await db
      .updateTable("media")
      .set({ is_adult: 1 })
      .where("internal_id", "=", 3)
      .execute();

    const clean = await browsePage(db, 1);

    expect(clean.rows.map((row) => row.internal_id)).toEqual([1, 2]);
    expect(clean.total).toBe(2);

    const withAdult = await browsePage(db, 1, { nsfw: true });

    expect(withAdult.rows.map((row) => row.internal_id)).toEqual([1, 3, 2]);
    expect(withAdult.total).toBe(3);
  });

  it("sorts browse by score and year", async () => {
    const byScore = await browsePage(db, 1, null, "score");

    expect(byScore.rows.map((row) => row.internal_id)).toEqual([1, 2, 3]);

    const byYear = await browsePage(db, 1, null, "year");

    expect(byYear.rows.map((row) => row.internal_id)).toEqual([3, 1, 2]);
  });

  it("joins detail blocks for one work", async () => {
    const detail = await mediaDetail(db, 1);

    expect(detail).not.toBeNull();
    expect(detail?.genres).toEqual(["Sci-Fi"]);
    expect(detail?.tags).toEqual([{ raw: "Space", rank: 90 }]);
    expect(detail?.people).toEqual([{ person: "Studio X", role: "studio" }]);
    expect(detail?.refs).toEqual([{ provider: "mal", external_id: "21" }]);
  });

  it("returns null detail for unknown ids", async () => {
    const detail = await mediaDetail(db, 999);

    expect(detail).toBeNull();
  });

  it("derives score rank and parses score scale for detail", async () => {
    await db
      .updateTable("media")
      .set({
        score_raw: JSON.stringify({
          value: 85,
          scale: 100,
          votes: 5000,
          kind: "weighted",
        }),
      })
      .where("internal_id", "=", 1)
      .execute();
    await deriveScoreRanks(db);

    const top = await mediaDetail(db, 1);

    expect(top?.media.score_rank).toBe(1);
    expect(top?.media.score_scale).toBe(100);
    expect(top?.media.score_votes).toBe(5000);

    const mid = await mediaDetail(db, 3);

    expect(mid?.media.score_rank).toBe(2);

    // manga rows rank inside their own partition, never against anime
    const manga = await mediaDetail(db, 2);

    expect(manga?.media.score_rank).toBe(1);
  });

  it("ranks score ties equal and leaves unscored rows out", async () => {
    const now = new Date().toISOString();

    await db
      .insertInto("media")
      .values([
        {
          internal_id: 4,
          provider: "anilist",
          external_id: "4",
          type: "anime",
          title_romaji: "Twin A",
          score: 85,
          updated_at: now,
        },
        {
          internal_id: 5,
          provider: "anilist",
          external_id: "5",
          type: "anime",
          title_romaji: "Twin B",
          score: 85,
          updated_at: now,
        },
        {
          internal_id: 6,
          provider: "anilist",
          external_id: "6",
          type: "anime",
          title_romaji: "Unscored",
          updated_at: now,
        },
      ])
      .execute();
    await deriveScoreRanks(db);

    const rows = await db
      .selectFrom("media")
      .select(["internal_id", "score_rank"])
      .orderBy("internal_id", "asc")
      .execute();

    // the three 85s tie at rank 1, the 60 lands after them, the unscored
    // row stays null and the manga row ranks inside its own partition
    expect(rows.map((row) => row.score_rank)).toEqual([1, 1, 4, 1, 1, null]);
  });

  it("attaches per-source facts and keeps conflicts out of the clean rows", async () => {
    await db
      .insertInto("library")
      .values({
        internal_id: 2,
        status: "reading",
        progress: 10,
        updated_at: new Date().toISOString(),
      })
      .execute();

    const result = await libraryList(db);

    expect(result.rows.map((row) => row.internal_id)).toEqual([2]);
    expect(result.conflicts.map((row) => row.internal_id)).toEqual([1]);
    expect(result.conflicts[0]?.sources).toEqual([
      {
        source: "mal",
        source_ref: "21",
        status: "watching",
        score: 8,
        progress: 3,
      },
    ]);
    expect(result.rows[0]?.sources).toEqual([]);
  });

  it("scopes library rows and conflicts to the enabled types", async () => {
    await db
      .insertInto("library")
      .values({
        internal_id: 2,
        status: "reading",
        progress: 10,
        updated_at: new Date().toISOString(),
      })
      .execute();

    const mangaOnly = await libraryList(
      db,
      null,
      "updated",
      1,
      new Set(["manga"]),
    );

    expect(mangaOnly.rows.map((row) => row.internal_id)).toEqual([2]);
    expect(mangaOnly.conflicts).toHaveLength(0);

    const allTypes = await libraryList(
      db,
      null,
      "updated",
      1,
      new Set(["anime", "manga"]),
    );

    expect(allTypes.rows.map((row) => row.internal_id)).toEqual([2]);
    expect(allTypes.conflicts.map((row) => row.internal_id)).toEqual([1]);
  });

  it("filters the library by romaji, english and native titles", async () => {
    await db
      .insertInto("library")
      .values({
        internal_id: 2,
        status: "reading",
        progress: 10,
        updated_at: new Date().toISOString(),
      })
      .execute();

    await db
      .updateTable("media")
      .set({ title_english: "Quiet Manga EN", title_native: "日本語タイトル" })
      .where("internal_id", "=", 2)
      .execute();

    const quiet = await libraryList(db, "Quiet");

    expect(quiet.rows).toHaveLength(1);
    expect(quiet.rows[0]?.internal_id).toBe(2);

    expect((await libraryList(db, "Quiet Manga EN")).rows).toHaveLength(1);

    expect((await libraryList(db, "日本語")).rows).toHaveLength(1);

    expect((await libraryList(db, "nosuchtitle")).rows).toHaveLength(0);

    expect((await libraryList(db, null)).rows).toHaveLength(1);
  });

  it("keeps the conflicts list complete regardless of the title filter", async () => {
    const result = await libraryList(db, "Quiet Manga");

    expect(result.rows).toHaveLength(0);
    expect(result.conflicts.map((row) => row.internal_id)).toEqual([1]);
  });

  it("paginates the clean rows and reports the total", async () => {
    const mediaValues: InsertObject<Database, "media">[] = [];
    const libraryValues: InsertObject<Database, "library">[] = [];

    for (let index = 0; index < 55; index++) {
      mediaValues.push({
        internal_id: 10 + index,
        provider: "anilist",
        external_id: String(10 + index),
        type: "manga",
        title_romaji: `Bulk ${index}`,
        updated_at: new Date().toISOString(),
      });
      libraryValues.push({
        internal_id: 10 + index,
        status: "planning",
        progress: 0,
        updated_at: new Date().toISOString(),
      });
    }

    await db.insertInto("media").values(mediaValues).execute();
    await db.insertInto("library").values(libraryValues).execute();

    const firstPage = await libraryList(db, null, "updated", 1);
    const secondPage = await libraryList(db, null, "updated", 2);

    expect(firstPage.rows).toHaveLength(50);
    expect(firstPage.total).toBe(55);
    expect(secondPage.rows).toHaveLength(5);
  });

  it("sorts the library by updated, title, score and progress", async () => {
    await db
      .insertInto("media")
      .values({
        internal_id: 4,
        provider: "anilist",
        external_id: "4",
        type: "manga",
        title_romaji: "Aardvark",
        updated_at: new Date().toISOString(),
      })
      .execute();

    await db
      .insertInto("library")
      .values([
        {
          internal_id: 2,
          status: "reading",
          score: 5,
          progress: 10,
          user_modified_at: "2026-12-01T00:00:00.000Z",
          updated_at: new Date().toISOString(),
        },
        {
          internal_id: 4,
          status: "completed",
          score: 9,
          progress: 40,
          updated_at: new Date().toISOString(),
        },
      ])
      .execute();

    const byUpdated = await libraryList(db, null, "updated");

    expect(byUpdated.rows.map((row) => row.internal_id)).toEqual([2, 4]);

    const byTitle = await libraryList(db, null, "title");

    expect(byTitle.rows.map((row) => row.internal_id)).toEqual([4, 2]);

    const byScore = await libraryList(db, null, "score");

    expect(byScore.rows.map((row) => row.internal_id)).toEqual([4, 2]);

    const byProgress = await libraryList(db, null, "progress");

    expect(byProgress.rows.map((row) => row.internal_id)).toEqual([4, 2]);
  });

  it("resolves queue candidates to media rows", async () => {
    const rows = await reviewQueueList(db);

    expect(rows[0]?.candidates).toEqual([
      {
        internal_id: 2,
        title: "Quiet Manga",
        cover_url: null,
        type: "manga",
        score: 70,
      },
    ]);
  });

  it("edits a library row and stamps user_modified_at", async () => {
    await applyLibraryEdit(db, 1, { status: "completed", progress: 12 });

    const row = await db
      .selectFrom("library")
      .select(["status", "progress", "needs_review", "user_modified_at"])
      .where("internal_id", "=", 1)
      .executeTakeFirstOrThrow();

    expect(row.status).toBe("completed");
    expect(row.progress).toBe(12);
    expect(row.needs_review).toBe(0);
    expect(row.user_modified_at).not.toBeNull();
  });

  it("rejects edits to unknown library rows", async () => {
    await expect(
      applyLibraryEdit(db, 999, { status: "completed" }),
    ).rejects.toThrow(/no library row/);
  });

  it("resolves a queue entry by linking a new library row and source facts", async () => {
    await resolveReviewEntry(db, 1, 2);

    const entry = await db
      .selectFrom("review_queue")
      .select(["resolved", "resolved_internal_id"])
      .where("id", "=", 1)
      .executeTakeFirstOrThrow();

    expect(entry.resolved).toBe(1);
    expect(entry.resolved_internal_id).toBe(2);

    const source = await db
      .selectFrom("library_sources")
      .selectAll()
      .where("internal_id", "=", 2)
      .executeTakeFirstOrThrow();

    expect(source.source).toBe("mal");
    expect(source.source_ref).toBe("999");
  });

  it("rejects a queue entry without linking", async () => {
    await resolveReviewEntry(db, 1, null);

    const entry = await db
      .selectFrom("review_queue")
      .select(["resolved", "resolved_internal_id"])
      .where("id", "=", 1)
      .executeTakeFirstOrThrow();

    expect(entry.resolved).toBe(1);
    expect(entry.resolved_internal_id).toBeNull();

    const rows = await reviewQueueList(db);
    expect(rows).toHaveLength(0);
  });

  it("lists only unresolved queue entries", async () => {
    await resolveReviewEntry(db, 1, null);

    await db
      .insertInto("review_queue")
      .values({
        raw_title: "Second Entry",
        source: "mal",
        source_ref: "1234",
        media_type: null,
        candidates: "[]",
        resolved: 0,
      })
      .execute();

    const rows = await reviewQueueList(db);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.raw_title).toBe("Second Entry");
    expect(rows[0]?.candidates).toEqual([]);
  });
});
