import { normaliseMedia } from "@crawl/providers/anilist/normalise";
import { anilistPartitions } from "@crawl/providers/anilist/partitions";
import { buildQuery } from "@crawl/providers/anilist/query";
import type { AniListMedia } from "@crawl/providers/anilist/types";
import { describe, expect, it } from "vitest";

describe("anilistPartitions", () => {
  it("splits known-overflow manga partitions by year", () => {
    const partitions = anilistPartitions("manga");
    const mangaFalse = partitions.filter((p) =>
      p.key.startsWith("manga-MANGA-false"),
    );

    expect(
      mangaFalse.every((p) => p.key.includes("-19") || p.key.includes("-20")),
    ).toBe(true);
    expect(partitions.some((p) => p.key === "manga-MANGA-false-2020")).toBe(
      true,
    );
  });

  it("keeps non-overflow partitions flat", () => {
    const partitions = anilistPartitions("manga");

    expect(partitions.some((p) => p.key === "manga-NOVEL-true")).toBe(true);
  });

  it("splits anime TV non-adult by year from 1963", () => {
    const partitions = anilistPartitions("anime");

    expect(partitions.some((p) => p.key === "anime-TV-false-1963")).toBe(true);
    expect(partitions.some((p) => p.key === "anime-TV-false-2026")).toBe(true);
    expect(partitions.some((p) => p.key === "anime-TV-true")).toBe(true);
  });

  it("partition keys are unique and non-empty", () => {
    for (const type of ["anime", "manga"] as const) {
      const keys = anilistPartitions(type).map((p) => p.key);

      expect(new Set(keys).size).toBe(keys.length);
      expect(keys.every((key) => key.length > 0)).toBe(true);
    }
  });

  it("manga year partitions filter on a startDate bucket", () => {
    const partitions = anilistPartitions("manga");
    const y2020 = partitions.find((p) => p.key === "manga-MANGA-false-2020");

    expect(y2020).toBeDefined();
    expect((y2020 as { filters: string }).filters).toContain(
      "startDate_greater: 20191231",
    );
    expect((y2020 as { filters: string }).filters).toContain(
      "startDate_lesser: 20201231",
    );
  });

  it("anime year partitions filter on seasonYear", () => {
    const partitions = anilistPartitions("anime");
    const y2020 = partitions.find((p) => p.key === "anime-TV-false-2020");

    expect(y2020).toBeDefined();
    expect((y2020 as { filters: string }).filters).toContain(
      "seasonYear: 2020",
    );
  });
});

describe("buildQuery", () => {
  it("embeds partition filters and the media type", () => {
    const { query } = buildQuery(
      "manga",
      "format: NOVEL, isAdult: false, seasonYear: 2007",
    );

    expect(query).toContain(
      "media(type: MANGA, format: NOVEL, isAdult: false, seasonYear: 2007)",
    );
    expect(query).toContain("chapters volumes");
  });

  it("anime queries omit manga fields", () => {
    const { query } = buildQuery("anime", "format: TV, isAdult: false");

    expect(query).toContain("media(type: ANIME, format: TV, isAdult: false)");
    expect(query).not.toContain("chapters");
  });
});

const bebopRaw = {
  id: 1,
  idMal: 1,
  title: {
    romaji: "Cowboy Bebop",
    english: "Cowboy Bebop",
    native: "Cowboy Bebop",
  },
  genres: ["Action", "Adventure", "Comedy", "Sci-Fi"],
  tags: [
    { name: "Space", rank: 94 },
    { name: "Crime", rank: 92 },
    { name: "Episodic", rank: 89 },
  ],
  studios: { nodes: [{ name: "Sunrise" }] },
  staff: {
    edges: [
      { role: "Director", node: { name: { full: "Shinichirou Watanabe" } } },
      {
        role: "Script (eps 17, 21)",
        node: { name: { full: "Shinichirou Watanabe" } },
      },
      {
        role: "CHIEF_ANIMATION_DIRECTION",
        node: { name: { full: "Toshihiro Kawamoto" } },
      },
    ],
  },
  averageScore: 86,
  popularity: 200000,
  format: "TV",
  status: "FINISHED",
  seasonYear: 1998,
  startDate: { year: 1998 },
  countryOfOrigin: "JP",
  isAdult: false,
  coverImage: {
    extraLarge:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1.jpg",
    large:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx1.jpg",
  },
  description: "No more aftertaste...",
} satisfies AniListMedia;

describe("normaliseMedia", () => {
  it("maps the Cowboy Bebop live fixture", () => {
    const entry = normaliseMedia(bebopRaw, "anime");

    expect(entry.provider).toBe("anilist");
    expect(entry.externalId).toBe("1");
    expect(entry.type).toBe("anime");
    expect(entry.refs.mal).toBe("1");
    expect(entry.tags).toHaveLength(3);
    expect(entry.studios).toEqual(["Sunrise"]);
    // deduped by name, first role wins (FAVOURITES_DESC order upstream)
    expect(entry.staff).toContainEqual({
      name: "Shinichirou Watanabe",
      role: "Director",
    });
    expect(entry.score).toBe(86);
    expect(entry.scoreRaw).toEqual({
      value: 86,
      scale: 100,
      votes: null,
      kind: "weighted",
    });
    expect(entry.popularity).toBe(200000);
    expect(entry.format).toBe("Tv");
    expect(entry.status).toBe("Finished");
  });

  it("omits refs.mal when idMal is 0 or null", () => {
    const entry = normaliseMedia({ ...bebopRaw, idMal: 0 }, "anime");

    expect(entry.refs.mal).toBeUndefined();
  });

  it("maps countryOfOrigin through", () => {
    const entry = normaliseMedia(bebopRaw, "anime");

    expect(entry.country).toBe("JP");

    const manhwa = normaliseMedia(
      { ...bebopRaw, countryOfOrigin: "KR" },
      "manga",
    );

    expect(manhwa.country).toBe("KR");
    expect(
      normaliseMedia({ ...bebopRaw, countryOfOrigin: null }, "manga").country,
    ).toBeNull();
  });

  it("title-cases enum roles", () => {
    const entry = normaliseMedia(bebopRaw, "anime");

    expect(entry.staff).toContainEqual({
      name: "Toshihiro Kawamoto",
      role: "Chief Animation Direction",
    });
  });

  it("maps the provider adult flag", () => {
    expect(normaliseMedia(bebopRaw, "anime").isAdult).toBe(false);

    expect(
      normaliseMedia({ ...bebopRaw, isAdult: true }, "anime").isAdult,
    ).toBe(true);
  });

  it("prefers the extraLarge cover and falls back to large", () => {
    expect(normaliseMedia(bebopRaw, "anime").coverUrl).toBe(
      bebopRaw.coverImage.extraLarge,
    );

    const largeOnly = normaliseMedia(
      {
        ...bebopRaw,
        coverImage: { extraLarge: null, large: bebopRaw.coverImage.large },
      },
      "anime",
    );

    expect(largeOnly.coverUrl).toBe(bebopRaw.coverImage.large);
    expect(
      normaliseMedia({ ...bebopRaw, coverImage: null }, "anime").coverUrl,
    ).toBeNull();
  });

  it("strips episode annotations from roles", () => {
    const entry = normaliseMedia(bebopRaw, "anime");

    expect(entry.staff).not.toContainEqual(
      expect.objectContaining({ role: "Script (eps 17, 21)" }),
    );
  });
});
