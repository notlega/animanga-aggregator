import type { NormalisedEntry } from "@crawl/types";
import { openDb } from "@db/connection";
import {
  type IngestContext,
  type IngestStats,
  ingestEntry,
  planEntry,
  writeFeatureRows,
} from "@db/ingest";
import type { Database } from "@db/types";
import {
  buildTaxonomy,
  type TaxonomyFile,
  TaxonomyFileSchema,
} from "@libs/taxonomy";
import type { Kysely } from "kysely";
import { beforeEach, describe, expect, it } from "vitest";

const taxonomyFile: TaxonomyFile = {
  version: 1,
  entries: [
    {
      id: "sci-fi",
      name: "Sci-Fi",
      kind: "genre",
      adult: false,
      note: "",
      aliases: {
        anilist: ["Sci-Fi"],
        mal: [],
        mangabaka: [],
        anidb: [],
        comick: [],
      },
    },
    {
      id: "space",
      name: "Space",
      kind: "tag",
      adult: false,
      note: "",
      aliases: {
        anilist: ["Space"],
        mal: [],
        mangabaka: [],
        anidb: [],
        comick: [],
      },
    },
    {
      id: "ecchi",
      name: "Ecchi",
      kind: "genre",
      adult: true,
      note: "",
      aliases: {
        anilist: ["Ecchi"],
        mal: [],
        mangabaka: [],
        anidb: [],
        comick: [],
      },
    },
  ],
};

const entry = (
  externalId: number,
  refs: Record<string, string> = {},
): NormalisedEntry => ({
  provider: "anilist",
  externalId: String(externalId),
  refs,
  type: "anime",
  titles: { romaji: `t${externalId}`, english: null, native: null },
  country: null,
  coverUrl: null,
  genres: ["Sci-Fi", "UnknownGenre"],
  tags: [
    { name: "Space", rank: 90 },
    { name: "Mystery", rank: 60 },
  ],
  studios: ["Sunrise"],
  staff: [{ name: "Watanabe", role: "Director" }],
  score: 86,
  scoreRaw: { value: 86, scale: 100, votes: null, kind: "weighted" },
  popularity: 1000,
  popularityRank: null,
  format: "TV",
  status: "Finished",
  seasonYear: 1998,
  startYear: 1998,
  synopsis: null,
});

describe("ingestEntry", () => {
  let db: Kysely<Database>;
  let ctx: IngestContext;

  beforeEach(async () => {
    db = await openDb(":memory:");

    const stats: IngestStats = { entries: 0, unmappedTags: new Map() };

    ctx = {
      db,
      taxonomy: buildTaxonomy(TaxonomyFileSchema.parse(taxonomyFile)),
      stats,
    };
  });

  it("inserts the media row with mapped genres and tags", async () => {
    await ingestEntry(entry(1), ctx);

    const media = await db.selectFrom("media").selectAll().execute();

    expect(media).toHaveLength(1);
    expect(media[0].external_id).toBe("1");

    const genres = await db.selectFrom("media_genres").selectAll().execute();

    expect(genres).toHaveLength(1);
    expect(genres[0].canonical_id).toBe("sci-fi");

    const tags = await db.selectFrom("media_tags").selectAll().execute();

    expect(tags.find((t) => t.raw === "Space")?.canonical_id).toBe("space");
    expect(tags.find((t) => t.raw === "Mystery")?.canonical_id).toBeNull();
  });

  it("stores the cover url and updates it on conflict", async () => {
    await ingestEntry(
      { ...entry(1), coverUrl: "https://s4.anilist.co/old.jpg" },
      ctx,
    );
    await ingestEntry(
      { ...entry(1), coverUrl: "https://s4.anilist.co/new.jpg" },
      ctx,
    );

    const media = await db
      .selectFrom("media")
      .select(["cover_url"])
      .where("external_id", "=", "1")
      .executeTakeFirstOrThrow();

    expect(media.cover_url).toBe("https://s4.anilist.co/new.jpg");
  });

  it("stores the adult flag from adult-flagged taxonomy matches", async () => {
    await ingestEntry({ ...entry(20), genres: ["Ecchi"], tags: [] }, ctx);

    const media = await db
      .selectFrom("media")
      .select("is_adult")
      .where("external_id", "=", "20")
      .executeTakeFirstOrThrow();

    expect(media.is_adult).toBe(1);
  });

  it("lets the provider adult flag override the taxonomy", async () => {
    await ingestEntry(
      { ...entry(21), genres: ["Ecchi"], tags: [], isAdult: false },
      ctx,
    );

    const media = await db
      .selectFrom("media")
      .select("is_adult")
      .where("external_id", "=", "21")
      .executeTakeFirstOrThrow();

    expect(media.is_adult).toBe(0);
  });

  it("stores the provider adult flag without taxonomy matches", async () => {
    await ingestEntry(
      { ...entry(22), genres: ["Action"], tags: [], isAdult: true },
      ctx,
    );

    const media = await db
      .selectFrom("media")
      .select("is_adult")
      .where("external_id", "=", "22")
      .executeTakeFirstOrThrow();

    expect(media.is_adult).toBe(1);
  });

  it("links refs into media_ids", async () => {
    await ingestEntry(entry(1, { mal: "42" }), ctx);

    const ids = await db.selectFrom("media_ids").selectAll().execute();

    expect(ids.map((i) => i.external_id).sort()).toEqual(["1", "42"]);
  });

  it("counts unmapped tags for the curation report", async () => {
    await ingestEntry(entry(1), ctx);

    // genres never count toward the unmapped report, tags only
    expect(ctx.stats.unmappedTags.get("Mystery")).toBe(1);
    expect(ctx.stats.unmappedTags.has("Space")).toBe(false);
  });

  it("is idempotent on rerun", async () => {
    await ingestEntry(entry(1), ctx);
    await ingestEntry(entry(1), ctx);

    const media = await db.selectFrom("media").selectAll().execute();
    const ids = await db.selectFrom("media_ids").selectAll().execute();

    // media_people holds staff and studios: Director + Sunrise
    const people = await db.selectFrom("media_people").selectAll().execute();

    expect(media).toHaveLength(1);

    // the own-id claim dedupes against the unique key on rerun
    expect(ids).toHaveLength(1);
    expect(people).toHaveLength(2);
  });

  it("accumulates refs but replaces features on rerun", async () => {
    await ingestEntry(entry(1), ctx);
    await ingestEntry(entry(1, { mal: "42" }), ctx);

    const ids = await db.selectFrom("media_ids").selectAll().execute();
    const tags = await db.selectFrom("media_tags").selectAll().execute();

    // (anilist, 1) deduped across both passes plus (mal, 42)
    expect(ids).toHaveLength(2);
    expect(tags).toHaveLength(2);
  });

  it("keeps media_ids claims unique across rebuilds", async () => {
    await ingestEntry(entry(1, { mal: "42" }), ctx);
    await ingestEntry(entry(1, { mal: "42" }), ctx);

    const ids = await db.selectFrom("media_ids").selectAll().execute();

    // (anilist, 1) and (mal, 42), the second pass conflicts and does nothing
    expect(ids).toHaveLength(2);
  });

  it("writes library rows only after the catalog row exists", async () => {
    await ingestEntry(entry(1), ctx);

    await db
      .insertInto("library")
      .values({
        internal_id: 1,
        status: "watching",
        score: 8,
        progress: 3,
        updated_at: new Date().toISOString(),
      })
      .execute();

    await ingestEntry(entry(1), ctx);

    const library = await db.selectFrom("library").selectAll().execute();

    expect(library).toHaveLength(1);
    expect(library[0].score).toBe(8);
  });

  it("lands identical rows through the batched path", async () => {
    await ingestEntry(entry(1, { mal: "42" }), ctx);

    const plan = planEntry(entry(2, { mal: "43" }), ctx);

    const inserted = await db
      .insertInto("media")
      .values(plan.mediaRow)
      .returning("internal_id")
      .executeTakeFirstOrThrow();

    await writeFeatureRows(db, [{ plan, internalId: inserted.internal_id }]);

    const ids = await db.selectFrom("media_ids").selectAll().execute();
    const genres = await db
      .selectFrom("media_genres")
      .selectAll()
      .where("internal_id", "=", inserted.internal_id)
      .execute();
    const tags = await db
      .selectFrom("media_tags")
      .selectAll()
      .where("internal_id", "=", inserted.internal_id)
      .execute();
    const people = await db
      .selectFrom("media_people")
      .selectAll()
      .where("internal_id", "=", inserted.internal_id)
      .execute();

    expect(
      ids
        .filter((i) => i.internal_id === inserted.internal_id)
        .map((i) => i.external_id)
        .sort(),
    ).toEqual(["2", "43"]);
    expect(genres).toHaveLength(1);
    expect(genres[0].canonical_id).toBe("sci-fi");
    expect(tags.find((t) => t.raw === "Mystery")?.canonical_id).toBeNull();
    expect(people).toHaveLength(2);
  });

  it("appends provenance tags to the synopsis", async () => {
    await ingestEntry(
      {
        ...entry(1),
        synopsis: "A space mystery.",
        tags: [
          { name: "Space", rank: 90 },
          { name: "Adapted to Anime", rank: null },
          { name: "Based on a Web Novel", rank: null },
        ],
      },
      ctx,
    );

    const media = await db.selectFrom("media").selectAll().execute();

    expect(media[0].synopsis).toBe(
      "A space mystery. adapted to anime. based on a web novel.",
    );
  });

  it("builds a provenance-only synopsis when the provider sent none", async () => {
    await ingestEntry(
      {
        ...entry(1),
        synopsis: null,
        tags: [{ name: "Award-Nominated Work", rank: null }],
      },
      ctx,
    );

    const media = await db.selectFrom("media").selectAll().execute();

    expect(media[0].synopsis).toBe("award-nominated work.");
  });

  it("keeps the synopsis untouched when no provenance tag matches", async () => {
    await ingestEntry({ ...entry(1), synopsis: "A space mystery." }, ctx);

    const media = await db.selectFrom("media").selectAll().execute();

    expect(media[0].synopsis).toBe("A space mystery.");
  });

  it("keeps mal cross-type twins on one external id apart", async () => {
    const anime = {
      ...entry(1),
      provider: "mal" as const,
      titles: { romaji: "Oreimo", english: null, native: null },
    };
    const manga = {
      ...entry(1),
      provider: "mal" as const,
      type: "manga" as const,
      titles: { romaji: "Kage no Matsuri", english: null, native: null },
    };

    await ingestEntry(anime, ctx);
    await ingestEntry(manga, ctx);

    const media = await db.selectFrom("media").selectAll().execute();

    expect(media).toHaveLength(2);
    expect(new Set(media.map((row) => row.internal_id)).size).toBe(2);
    expect(media.map((row) => row.type).sort()).toEqual(["anime", "manga"]);
  });
});
