import type { NormalisedEntry } from "@crawl/types";
import { openDb } from "@db/connection";
import { type IngestContext, type IngestStats, ingestEntry } from "@db/ingest";
import {
  buildTaxonomy,
  type TaxonomyFile,
  TaxonomyFileSchema,
} from "@libs/taxonomy";
import { similar } from "@recs/engine";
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
      id: "school",
      name: "School",
      kind: "tag",
      adult: false,
      note: "",
      aliases: {
        anilist: ["School"],
        mal: [],
        mangabaka: [],
        anidb: [],
        comick: [],
      },
    },
    {
      id: "adventure",
      name: "Adventure",
      kind: "genre",
      adult: false,
      note: "",
      aliases: {
        anilist: ["Adventure"],
        mal: [],
        mangabaka: [],
        anidb: [],
        comick: [],
      },
    },
  ],
};

let seq = 0;

const work = (
  title: string,
  overrides: Partial<NormalisedEntry> = {},
): NormalisedEntry => {
  seq += 1;

  return {
    provider: "anilist",
    externalId: String(seq),
    refs: {},
    type: "anime",
    titles: { romaji: title, english: null, native: null },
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
    ...overrides,
  };
};

const weights = { genres: 1, tags: 2, studios: 1.5, staff: 1.5, dense: 0 };

describe("similar", () => {
  let db: Awaited<ReturnType<typeof openDb>>;
  let ctx: IngestContext;

  beforeEach(async () => {
    seq = 0;
    db = await openDb(":memory:");

    const stats: IngestStats = { entries: 0, unmappedTags: new Map() };

    ctx = {
      db,
      taxonomy: buildTaxonomy(TaxonomyFileSchema.parse(taxonomyFile)),
      stats,
    };

    await ingestEntry(
      work("source", {
        genres: ["Sci-Fi"],
        tags: [{ name: "Space", rank: 90 }],
        studios: ["Sunrise"],
        staff: [{ name: "Watanabe", role: "Director" }],
        refs: { mal: "100" },
      }),
      ctx,
    );

    await ingestEntry(
      work("near-clone", {
        genres: ["Sci-Fi"],
        tags: [{ name: "Space", rank: 90 }],
        studios: ["Sunrise"],
        staff: [{ name: "Watanabe", role: "Director" }],
        refs: { mal: "100" },
      }),
      ctx,
    );

    await ingestEntry(work("genre-only", { genres: ["Sci-Fi"] }), ctx);
    await ingestEntry(
      work("unrelated", { tags: [{ name: "School", rank: 90 }] }),
      ctx,
    );
  });

  it("ranks near clones above genre-only matches", async () => {
    const results = await similar(db, 1, { weights });
    const titles = results.map((r) => r.title);

    expect(titles.indexOf("near-clone")).toBeLessThan(
      titles.indexOf("genre-only"),
    );
    expect(titles).not.toContain("unrelated");
  });

  it("excludes franchise members sharing an id namespace entry", async () => {
    const results = await similar(db, 1, { weights, excludeFranchise: true });

    expect(results.map((r) => r.title)).not.toContain("near-clone");
  });

  it("includes franchise members when exclusion is off", async () => {
    const results = await similar(db, 1, { weights });

    expect(results.map((r) => r.title)).toContain("near-clone");
  });

  it("respects minScore and limit", async () => {
    const results = await similar(db, 1, { weights, minScore: 2.5, limit: 1 });

    expect(results).toHaveLength(1);
    expect(results[0].title).toBe("near-clone");
  });

  it("scores under 500ms on 500 synthetic entries", async () => {
    for (let i = 0; i < 500; i += 1) {
      await ingestEntry(
        work(`bulk-${i}`, {
          tags: [{ name: "Space", rank: 50 }],
          genres: ["Sci-Fi"],
        }),
        ctx,
      );
    }

    const startedAt = Date.now();
    const results = await similar(db, 1, { weights });

    expect(results.length).toBeGreaterThan(0);
    expect(Date.now() - startedAt).toBeLessThan(500);
  });

  it("scores from sql aggregates matching the set fns", async () => {
    // source: genre Sci-Fi shared, tags Space 80 and School 40
    // candidate: adds genre Adventure, tag ranks Space 60 and School null
    // expected: genres jaccard 1 / (1 + 2 - 1) = 0.5
    // expected: tags (0.8 * 0.6 + 0.4 * 0.5) / 2 = 0.34
    await ingestEntry(
      work("aggregate-source", {
        genres: ["Sci-Fi"],
        tags: [
          { name: "Space", rank: 80 },
          { name: "School", rank: 40 },
        ],
      }),
      ctx,
    );

    await ingestEntry(
      work("aggregate-candidate", {
        genres: ["Sci-Fi", "Adventure"],
        tags: [
          { name: "Space", rank: 60 },
          { name: "School", rank: null },
        ],
      }),
      ctx,
    );

    const results = await similar(db, 5, { weights });

    const hit = results.find((result) => result.internalId === 6);

    expect(hit).toBeDefined();
    expect(hit?.breakdown.genres).toBeCloseTo(0.5);
    expect(hit?.breakdown.tags).toBeCloseTo(0.34);
    expect(hit?.breakdown.studios).toBe(0);
    expect(hit?.breakdown.staff).toBe(0);
  });

  it("filters the pool by facet before ranking", async () => {
    await ingestEntry(
      work("filter-source", {
        genres: ["Sci-Fi"],
        tags: [{ name: "Space", rank: 80 }],
      }),
      ctx,
    );

    await ingestEntry(
      work("filter-keep", {
        genres: ["Sci-Fi"],
        format: "TV",
        score: 85,
      }),
      ctx,
    );

    await ingestEntry(
      work("filter-format", {
        genres: ["Sci-Fi"],
        format: "Movie",
      }),
      ctx,
    );

    await ingestEntry(
      work("filter-low", {
        genres: ["Sci-Fi"],
        format: "TV",
        score: 40,
      }),
      ctx,
    );

    const results = await similar(db, 5, {
      weights,
      filters: { format: "TV", minScore: 50 },
    });

    expect(results.map((result) => result.title)).toEqual(["filter-keep"]);
  });
});
