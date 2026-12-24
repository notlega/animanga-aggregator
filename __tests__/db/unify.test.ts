import type { NormalisedEntry } from "@crawl/types";
import { openDb } from "@db/connection";
import { type IngestContext, type IngestStats, ingestEntry } from "@db/ingest";
import type { Database } from "@db/types";
import { unify } from "@db/unify";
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
  ],
};

const anilistEntry = (externalId: number): NormalisedEntry => ({
  provider: "anilist",
  externalId: String(externalId),
  refs: { mal: "99" },
  type: "manga",
  titles: { romaji: `t${externalId}`, english: null, native: null },
  country: null,
  coverUrl: null,
  genres: [],
  tags: [],
  studios: [],
  staff: [],
  score: null,
  scoreRaw: null,
  popularity: null,
  popularityRank: null,
  format: null,
  status: null,
  seasonYear: null,
  startYear: null,
  synopsis: null,
});

const mangabakaEntry = (
  externalId: number,
  malRef = "99",
): NormalisedEntry => ({
  provider: "mangabaka",
  externalId: String(externalId),
  refs: { mal: malRef },
  type: "manga",
  titles: { romaji: `b${externalId}`, english: null, native: null },
  country: null,
  coverUrl: null,
  genres: [],
  tags: [{ name: "Space", rank: 80 }],
  studios: [],
  staff: [{ name: "Yun", role: "Author" }],
  score: null,
  scoreRaw: null,
  popularity: null,
  popularityRank: null,
  format: "Manhwa",
  status: null,
  seasonYear: null,
  startYear: null,
  synopsis: null,
});

const malEntry = (externalId: number): NormalisedEntry => ({
  provider: "mal",
  externalId: String(externalId),
  refs: {},
  type: "manga",
  titles: { romaji: `m${externalId}`, english: null, native: null },
  country: "JP",
  coverUrl: null,
  genres: [],
  tags: [],
  studios: [],
  staff: [],
  score: null,
  scoreRaw: null,
  popularity: null,
  popularityRank: null,
  format: null,
  status: null,
  seasonYear: null,
  startYear: null,
  synopsis: null,
});

const animeEntry = (externalId: number): NormalisedEntry => ({
  provider: "anilist",
  externalId: String(externalId),
  refs: { mal: "99" },
  type: "anime",
  titles: { romaji: `a${externalId}`, english: null, native: null },
  country: "JP",
  coverUrl: null,
  genres: [],
  tags: [],
  studios: [],
  staff: [],
  score: null,
  scoreRaw: null,
  popularity: null,
  popularityRank: null,
  format: "Tv",
  status: null,
  seasonYear: null,
  startYear: null,
  synopsis: null,
});

describe("unify", () => {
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

    // both works claim (mal, 99), the shared claim links them
    await ingestEntry(anilistEntry(5), ctx);
    await ingestEntry(mangabakaEntry(77), ctx);
  });

  it("finds the shared-claim component with the anilist row canonical", async () => {
    const plan = await unify(db, { apply: false, prune: false });

    expect(plan.components).toHaveLength(1);

    const component = plan.components[0];

    const media = await db.selectFrom("media").selectAll().execute();

    expect(component?.canonical).toBe(
      media.find((row) => row.provider === "anilist")?.internal_id,
    );
    expect(component?.members).toHaveLength(1);
  });

  it("ranks mal above mangabaka in a shared-claim component", async () => {
    // mal 55 pairs with mangabaka 88 away from the seeded (mal, 99) pair,
    // so the rank check reads its own component
    await ingestEntry(malEntry(55), ctx);
    await ingestEntry(mangabakaEntry(88, "55"), ctx);

    const plan = await unify(db, { apply: false, prune: false });

    expect(plan.components).toHaveLength(2);

    const malId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "mal")
        .where("external_id", "=", "55")
        .executeTakeFirstOrThrow()
    ).internal_id;

    const mangabakaId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "mangabaka")
        .where("external_id", "=", "88")
        .executeTakeFirstOrThrow()
    ).internal_id;

    const component = plan.components.find(
      (entry) => entry.canonical === malId || entry.members.includes(malId),
    );

    expect(component?.canonical).toBe(malId);
    expect(component?.members).toEqual([mangabakaId]);
  });

  it("does not fold works across media types sharing one mal id", async () => {
    await ingestEntry(animeEntry(1), ctx);
    await ingestEntry(mangabakaEntry(2), ctx);
    await ingestEntry(animeEntry(3), ctx);

    const plan = await unify(db, { apply: false, prune: false });

    // the manga works all claim (mal, 99) and fold together, the two anime
    // fold with each other, the collision never crosses the type line
    expect(plan.components).toHaveLength(2);

    const animeId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "anilist")
        .where("external_id", "=", "1")
        .executeTakeFirstOrThrow()
    ).internal_id;

    const animeComponent = plan.components.find(
      (component) =>
        component.canonical === animeId || component.members.includes(animeId),
    );

    expect(animeComponent?.canonical).toBe(animeId);
    expect(animeComponent?.members).toHaveLength(1);

    const mangaId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "mangabaka")
        .where("external_id", "=", "2")
        .executeTakeFirstOrThrow()
    ).internal_id;

    expect(animeComponent?.members).not.toContain(mangaId);
  });

  it("leaves everything untouched on a dry run", async () => {
    await unify(db, { apply: false, prune: false });

    const media = await db.selectFrom("media").selectAll().execute();
    const tags = await db.selectFrom("media_tags").selectAll().execute();

    expect(media).toHaveLength(2);
    expect(tags).toHaveLength(1);
  });

  it("remaps library and queue rows and merges features on apply", async () => {
    const mangaId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "mangabaka")
        .executeTakeFirstOrThrow()
    ).internal_id;

    await db
      .insertInto("library")
      .values({
        internal_id: mangaId,
        status: "reading",
        progress: 4,
        updated_at: new Date().toISOString(),
      })
      .execute();

    await db
      .insertInto("review_queue")
      .values({
        raw_title: "b77",
        source: "mal",
        source_ref: "99",
        candidates: JSON.stringify([mangaId, mangaId]),
        resolved_internal_id: null,
        resolved: 0,
      })
      .execute();

    const plan = await unify(db, { apply: true, prune: false });

    expect(plan.libraryRows).toBe(1);
    expect(plan.queueRows).toBe(1);

    const library = await db.selectFrom("library").selectAll().execute();

    expect(library).toHaveLength(1);
    expect(library[0].internal_id).not.toBe(mangaId);

    const queue = await db.selectFrom("review_queue").selectAll().execute();

    expect(JSON.parse(String(queue[0].candidates))).toEqual([
      library[0].internal_id,
    ]);

    const canonicalId = library[0].internal_id;
    const tags = await db
      .selectFrom("media_tags")
      .selectAll()
      .where("internal_id", "=", canonicalId)
      .execute();
    const people = await db
      .selectFrom("media_people")
      .selectAll()
      .where("internal_id", "=", canonicalId)
      .execute();

    expect(tags).toHaveLength(1);
    expect(people).toHaveLength(1);
  });

  it("merges library rows when both twins are tracked", async () => {
    const mangaId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "mangabaka")
        .executeTakeFirstOrThrow()
    ).internal_id;

    const anilistId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "anilist")
        .executeTakeFirstOrThrow()
    ).internal_id;

    await db
      .insertInto("library")
      .values([
        {
          internal_id: anilistId,
          status: "reading",
          progress: 2,
          updated_at: new Date().toISOString(),
        },
        {
          internal_id: mangaId,
          status: "reading",
          score: 7,
          progress: 9,
          updated_at: new Date().toISOString(),
        },
      ])
      .execute();

    const plan = await unify(db, { apply: true, prune: false });

    // the member row folds away, the canonical row stays
    expect(plan.libraryRows).toBe(1);

    const library = await db.selectFrom("library").selectAll().execute();

    expect(library).toHaveLength(1);
    expect(library[0].internal_id).toBe(anilistId);
    expect(library[0].progress).toBe(9);
    expect(library[0].needs_review).toBe(1);
  });

  it("prunes the member and re-homes its claims", async () => {
    const mangaId = (
      await db
        .selectFrom("media")
        .select("internal_id")
        .where("provider", "=", "mangabaka")
        .executeTakeFirstOrThrow()
    ).internal_id;

    await db
      .insertInto("media_embeddings")
      .values({ internal_id: mangaId, vector: Buffer.alloc(388, 7) })
      .execute();

    const plan = await unify(db, { apply: true, prune: true });

    expect(plan.pruned).toBe(1);
    expect(plan.embeddingRows).toBe(1);

    const media = await db.selectFrom("media").selectAll().execute();
    const ids = await db.selectFrom("media_ids").selectAll().execute();

    expect(media).toHaveLength(1);
    expect(media[0].internal_id).not.toBe(mangaId);

    // the member's vector lands on the canonical row, the member row is gone
    const vectors = await db
      .selectFrom("media_embeddings")
      .selectAll()
      .execute();

    expect(vectors).toHaveLength(1);
    expect(vectors[0].internal_id).toBe(media[0].internal_id);
    expect(vectors[0].vector.length).toBe(388);

    const claims = ids.map((id) => `${id.provider}:${id.external_id}`).sort();

    // the member's (mal, 99) claim folds into the canonical row's existing one
    expect(claims).toEqual(["anilist:5", "mal:99", "mangabaka:77"]);
  });

  it("merges and prunes a three-member component in set statements", async () => {
    await ingestEntry(mangabakaEntry(88), ctx);

    const plan = await unify(db, { apply: true, prune: true });

    expect(plan.components).toHaveLength(1);
    expect(plan.pruned).toBe(2);

    const media = await db.selectFrom("media").selectAll().execute();
    const ids = await db.selectFrom("media_ids").selectAll().execute();

    expect(media).toHaveLength(1);
    expect(media[0].provider).toBe("anilist");

    // both members re-home their self-claims and the shared (mal, 99) ref,
    // which folds into the canonical row's existing one
    const claims = ids.map((id) => `${id.provider}:${id.external_id}`).sort();

    expect(claims).toEqual([
      "anilist:5",
      "mal:99",
      "mangabaka:77",
      "mangabaka:88",
    ]);

    const canonicalId = media[0].internal_id;
    const tags = await db
      .selectFrom("media_tags")
      .selectAll()
      .where("internal_id", "=", canonicalId)
      .execute();
    const people = await db
      .selectFrom("media_people")
      .selectAll()
      .where("internal_id", "=", canonicalId)
      .execute();

    // both members carried the same Space tag and the same Author row
    expect(tags).toHaveLength(1);
    expect(people).toHaveLength(1);
  });
});
