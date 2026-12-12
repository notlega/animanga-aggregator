import { describe, expect, it } from "vitest";

import { normaliseMedia } from "../providers/anilist/normalise";
import { buildQuery } from "../providers/anilist/query";
import type { AniListMedia } from "../providers/anilist/types";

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
  description: "No more aftertaste...",
} satisfies AniListMedia;

describe("normaliseMedia", () => {
  it("maps the Cowboy Bebop live fixture", () => {
    const entry = normaliseMedia(bebopRaw, "anime");

    expect(entry.provider).toBe("anilist");
    expect(entry.externalId).toBe("1");
    expect(entry.type).toBe("anime");
    expect(entry.refs.mal).toBe("1");
    expect(entry.titles.romaji).toBe("Cowboy Bebop");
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
    expect(entry.popularityRank).toBeNull();
    expect(entry.format).toBe("Tv");
    expect(entry.status).toBe("Finished");
    expect(entry.seasonYear).toBe(1998);
    expect(entry.startYear).toBe(1998);
  });

  it("omits refs.mal when idMal is 0 or null", () => {
    const entry = normaliseMedia({ ...bebopRaw, idMal: 0 }, "anime");

    expect(entry.refs.mal).toBeUndefined();
  });

  it("title-cases enum roles", () => {
    const entry = normaliseMedia(bebopRaw, "anime");

    expect(entry.staff).toContainEqual({
      name: "Toshihiro Kawamoto",
      role: "Chief Animation Direction",
    });
  });

  it("strips episode annotations from roles", () => {
    const entry = normaliseMedia(bebopRaw, "anime");

    expect(entry.staff).not.toContainEqual(
      expect.objectContaining({ role: "Script (eps 17, 21)" }),
    );
  });
});

describe("buildQuery", () => {
  it("targets ANIME without manga fields", () => {
    const { query } = buildQuery("anime");

    expect(query).toContain("media(type: ANIME)");
    expect(query).not.toContain("chapters");
  });

  it("targets MANGA with chapters and volumes", () => {
    const { query } = buildQuery("manga");

    expect(query).toContain("media(type: MANGA)");
    expect(query).toContain("chapters volumes");
  });
});
