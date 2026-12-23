import { createMalAdapter } from "@crawl/providers/mal/adapter";
import { MAL_ID_ENDS, malPartitions } from "@crawl/providers/mal/partitions";
import type { FetchLike } from "@crawl/types";
import { describe, expect, it } from "vitest";

const edgePayload = {
  malId: 1,
  title: "Cowboy Bebop",
  titleEnglish: "Cowboy Bebop",
  titleJapanese: "カウボーイビバップ",
  type: "TV",
  status: "Finished Airing",
  year: 1998,
  score: 8.75,
  scoredBy: 1084315,
  rank: 275,
  popularity: 41,
  members: 2103400,
  synopsis: "<br>Space western.",
  imageUrl: "https://cdn.myanimelist.net/images/anime/4/19644.jpg",
  genres: [{ name: "Action" }, { name: "Sci-Fi" }],
  themes: [{ name: "Space" }],
  demographics: [{ name: "Seinen" }],
  studios: [{ name: "Sunrise" }],
  aired: { from: "1998-04-03T00:00:00+00:00" },
};

const v4Payload = {
  mal_id: 2,
  title: "Anime Two",
  title_english: null,
  title_japanese: "アニメ2",
  type: "OVA",
  status: "Finished Airing",
  year: 1999,
  score: 7.1,
  scored_by: 1200,
  rank: 1500,
  popularity: 900,
  members: 30000,
  synopsis: "Second work.",
  images: { jpg: { large_image_url: "https://cdn.example/l.jpg" } },
  genres: [{ name: "Drama" }],
  explicit_genres: [],
  themes: [],
  demographics: [{ name: "Josei" }],
  studios: [{ name: "Studio B" }],
  authors: [{ name: "Author A", role: "Story" }],
  aired: { from: "1999-05-01T00:00:00+00:00" },
};

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200 });

const notFound = (): Response => new Response("not found", { status: 404 });

/** mirrors the lane split: multiples of 3 hit the edge fixture */
function mockFetches(): { edge: FetchLike; tenrai: FetchLike } {
  const edge: FetchLike = async (url) => {
    const id = Number(/\/(\d+)\/full$/.exec(String(url))?.[1]);

    if (id === 3) {
      return notFound();
    }

    return jsonResponse({ data: { ...edgePayload, malId: id } });
  };

  const tenrai: FetchLike = async (url) => {
    const id = Number(/\/(\d+)\/full$/.exec(String(url))?.[1]);

    return jsonResponse({ data: { ...v4Payload, mal_id: id } });
  };

  return { edge, tenrai };
}

function adapterUnderTest() {
  const { edge, tenrai } = mockFetches();

  return {
    edge,
    tenrai,
    adapter: createMalAdapter({
      type: "anime",
      edgeFetch: edge,
      tenraiFetch: tenrai,
    }),
  };
}

describe("mal adapter", () => {
  it("probes a page across both lanes and normalises each dialect", async () => {
    const { adapter } = adapterUnderTest();

    const result = await adapter.fetchPage({ key: "ids-1-5000" }, 1, "anime");

    expect(result.entries).toHaveLength(49);
    expect(result.hasNextPage).toBe(true);

    const first = result.entries[0];

    expect(first.provider).toBe("mal");
    expect(first.externalId).toBe("1");
    expect(first.titles).toEqual({
      romaji: "Anime Two",
      english: null,
      native: "アニメ2",
    });
    expect(first.format).toBe("Ova");
    expect(first.status).toBe("Finished Airing");
    expect(first.scoreRaw).toEqual({
      value: 7.1,
      scale: 10,
      votes: 1200,
      rank: 1500,
      kind: "mean",
    });
    expect(first.popularity).toBe(30000);
    expect(first.popularityRank).toBe(900);
    expect(first.country).toBeNull();
    expect(first.isAdult).toBe(false);
    expect(first.seasonYear).toBe(1999);
    expect(first.startYear).toBe(1999);
    expect(first.tags).toEqual([{ name: "Josei", rank: null }]);
    expect(first.studios).toEqual(["Studio B"]);
    expect(first.staff).toEqual([{ name: "Author A", role: "Story" }]);
    expect(first.coverUrl).toBe("https://cdn.example/l.jpg");

    const edgeEntry = result.entries.find((entry) => entry.externalId === "6");

    expect(edgeEntry?.titles).toEqual({
      romaji: "Cowboy Bebop",
      english: "Cowboy Bebop",
      native: "カウボーイビバップ",
    });
    expect(edgeEntry?.format).toBe("Tv");
    expect(edgeEntry?.scoreRaw).toEqual({
      value: 8.75,
      scale: 10,
      votes: 1084315,
      rank: 275,
      kind: "mean",
    });
    expect(edgeEntry?.popularityRank).toBe(41);
    expect(edgeEntry?.popularity).toBe(2103400);
    expect(edgeEntry?.staff).toEqual([]);
    expect(edgeEntry?.coverUrl).toBe(
      "https://cdn.myanimelist.net/images/anime/4/19644.jpg",
    );

    const second = result.entries[1];

    expect(second.externalId).toBe("2");
    expect(second.format).toBe("Ova");
    expect(second.coverUrl).toBe("https://cdn.example/l.jpg");
  });

  it("keeps entry order stable across lanes", async () => {
    const { adapter } = adapterUnderTest();

    const result = await adapter.fetchPage({ key: "ids-1-5000" }, 1, "anime");

    const ids = result.entries.map((entry) => Number(entry.externalId));

    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
    expect(ids).not.toContain(3);
  });

  it("throws on unexpected responses instead of recording them", async () => {
    const failing: FetchLike = async () =>
      new Response("boom", { status: 500 });

    const adapter = createMalAdapter({
      type: "anime",
      edgeFetch: failing,
      tenraiFetch: failing,
    });

    await expect(
      adapter.fetchPage({ key: "ids-1-5000" }, 1, "anime"),
    ).rejects.toThrow("HTTP 500");
  });
});

describe("malPartitions", () => {
  it("splits each type into disjoint bands covering the full id range", () => {
    for (const type of ["anime", "manga"] as const) {
      const bands = malPartitions(type);

      expect(bands[0]?.key).toBe("ids-1-5000");
      expect(bands.length).toBe(Math.ceil(MAL_ID_ENDS[type] / 5000));

      const parsed = bands.map((band) => {
        const match = /ids-(\d+)-(\d+)/.exec(band.key) as RegExpExecArray;

        return { first: Number(match[1]), last: Number(match[2]) };
      });

      for (let index = 1; index < parsed.length; index += 1) {
        expect(parsed[index].first).toBe(parsed[index - 1].last + 1);
      }

      expect(parsed[parsed.length - 1]?.last).toBe(MAL_ID_ENDS[type]);
    }
  });
});
